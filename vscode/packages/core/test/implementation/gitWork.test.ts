import { mkdir, writeFile, symlink } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CancellationTokenSource, NodeEnvironment, NodeProcessRunner } from '../../src';
import { GIT_TIMEOUT_MS, GitFailure, GitWork } from '../../src/implementation';
import { FakeProcessRunner } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';

const temp = useTempProjects();
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });
const runner = new NodeProcessRunner(new NodeEnvironment());

async function repository(hostile = false): Promise<{ dir: string; git: GitWork }> {
  const project = await temp.create(undefined, { hostileName: hostile });
  const dir = project.dir;
  const git = new GitWork(runner, dir);
  await runner.run({ argv: ['git', 'init', '-q', '-b', 'main'], cwd: dir });
  await runner.run({ argv: ['git', 'config', 'user.email', 'test@example.org'], cwd: dir });
  await runner.run({ argv: ['git', 'config', 'user.name', 'Test'], cwd: dir });
  return { dir, git };
}

async function file(dir: string, rel: string, text: string): Promise<void> {
  const target = path.join(dir, ...rel.split('/'));
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, text);
}

describe('GitWork', () => {
  it('a folder that is not a repository, and one with no commit', async () => {
    const project = await temp.create();
    const outside = new GitWork(runner, project.dir);
    expect(await outside.isRepository()).toBe(false);
    expect(await outside.head()).toBeUndefined();

    const { git } = await repository();
    expect(await git.isRepository()).toBe(true);
    expect(await git.head()).toBeUndefined();
    expect(await git.currentBranch()).toBe('main');
  });

  it('commits return full ids and carry no trailer or co-author line', async () => {
    const { dir, git } = await repository();
    await file(dir, 'a.txt', 'a\n');
    await git.add('a.txt');
    const id = await git.commit('Add a');
    expect(id).toMatch(/^[0-9a-f]{40}$/);
    expect(await git.head()).toBe(id);
    expect(await git.resolve('HEAD')).toBe(id);
    expect(await git.resolve('main')).toBe(id);
    expect(await git.resolve('no-such-branch')).toBeUndefined();
    const message = (await git.run('log', '-1', '--format=%B')).out;
    expect(message.trim()).toBe('Add a');
  });

  it('commits succeed when the repository asks for signed commits and no signing program works', async () => {
    const { dir, git } = await repository();
    await runner.run({ argv: ['git', 'config', 'commit.gpgsign', 'true'], cwd: dir });
    await runner.run({
      argv: ['git', 'config', 'gpg.program', path.join(dir, 'no-such-gpg')],
      cwd: dir,
    });
    await file(dir, 'a.txt', 'a\n');
    await git.add('a.txt');
    expect(await git.commit('Signed or not')).toMatch(/^[0-9a-f]{40}$/);
    await file(dir, 'b.txt', 'b\n');
    expect(await git.commitFiles('Second', 'b.txt')).toMatch(/^[0-9a-f]{40}$/);
  });

  it('commitFiles commits just the named paths even when others are staged', async () => {
    const { dir, git } = await repository();
    await file(dir, 'a.txt', 'a\n');
    await file(dir, 'b.txt', 'b\n');
    await git.add('a.txt', 'b.txt');
    await git.commit('Both');
    await file(dir, 'a.txt', 'a2\n');
    await file(dir, 'b.txt', 'b2\n');
    await git.add('b.txt');
    await git.commitFiles('Only a', 'a.txt');
    expect((await git.run('show', '--name-only', '--format=', 'HEAD')).out.trim()).toBe('a.txt');
    expect(await git.dirtyPaths()).toEqual(['b.txt']);
    expect(await git.hasStaged()).toBe(true);
  });

  it('add -f stages an ignored file', async () => {
    const { dir, git } = await repository();
    await file(dir, '.gitignore', '.acadus/runs/\n');
    await file(dir, '.acadus/runs/x.json', '{}');
    await git.add('.gitignore');
    await git.commit('ignore');
    await git.add('.acadus/runs/x.json');
    expect(await git.hasStaged()).toBe(true);
  });

  it('dirtyPaths lists tracked and untracked changes, renames by their new name, and honours the ignore prefixes', async () => {
    const { dir, git } = await repository();
    await file(dir, 'old name.txt', 'x\n');
    await file(dir, 'keep.txt', 'k\n');
    await git.add('old name.txt', 'keep.txt');
    await git.commit('base');
    expect(await git.dirtyPaths()).toEqual([]);
    await git.run('mv', 'old name.txt', 'new name.txt');
    await file(dir, 'keep.txt', 'changed\n');
    await file(dir, 'sub/untracked.txt', 'u\n');
    await file(dir, '.acadus/runs/r.json', '{}');
    await file(dir, '.acadus/agent-jobs/j.json', '{}');
    expect((await git.dirtyPaths()).sort()).toEqual([
      '.acadus/agent-jobs/j.json',
      '.acadus/runs/r.json',
      'keep.txt',
      'new name.txt',
      'sub/untracked.txt',
    ]);
    expect((await git.dirtyPaths(['.acadus/runs/', '.acadus/agent-jobs/'])).sort()).toEqual([
      'keep.txt',
      'new name.txt',
      'sub/untracked.txt',
    ]);
  });

  it('isCommittedUnchanged is false for an untracked, an edited and a missing file, true for a clean one', async () => {
    const { dir, git } = await repository();
    await file(dir, 'a.txt', 'a\n');
    expect(await git.isCommittedUnchanged('a.txt')).toBe(false);
    await git.add('a.txt');
    expect(await git.isCommittedUnchanged('a.txt')).toBe(false);
    await git.commit('a');
    expect(await git.isCommittedUnchanged('a.txt')).toBe(true);
    await file(dir, 'a.txt', 'edited\n');
    expect(await git.isCommittedUnchanged('a.txt')).toBe(false);
    expect(await git.isCommittedUnchanged('missing.txt')).toBe(false);
  });

  it('branches, worktrees and their removal', async () => {
    const { dir, git } = await repository();
    await file(dir, 'a.txt', 'a\n');
    await git.add('a.txt');
    const base = await git.commit('a');
    const parent = await temp.create();
    const worktree = path.join(parent.dir, 'work tree ü');
    expect(await git.branchExists('acadus/x')).toBe(false);
    await git.worktreeAdd(worktree, 'acadus/x', base);
    expect(await git.branchExists('acadus/x')).toBe(true);
    const inside = new GitWork(runner, worktree);
    expect(await inside.isRepository()).toBe(true);
    expect(await inside.head()).toBe(base);
    expect(await inside.currentBranch()).toBe('acadus/x');
    await expect(git.worktreeAdd(worktree, 'acadus/y', base)).rejects.toThrow(GitFailure);
    await git.worktreeRemove(worktree);
    await git.deleteBranch('acadus/x');
    expect(await git.branchExists('acadus/x')).toBe(false);
    // Removing what is not there is not an error.
    await git.worktreeRemove(worktree);
    await git.deleteBranch('acadus/x');
  });

  it('a failing must-command says what failed, with the git error', async () => {
    const { git } = await repository();
    await expect(git.commit('nothing staged')).rejects.toThrow(/^git -c failed: /);
    await expect(git.changedFiles('nope', 'HEAD')).rejects.toThrow(/^git diff failed: /);
  });

  it('showFile reads a path at a revision and says undefined for a missing one', async () => {
    const { dir, git } = await repository();
    await file(dir, 'a.txt', 'one\n');
    await git.add('a.txt');
    const first = await git.commit('one');
    await file(dir, 'a.txt', 'two\n');
    await git.add('a.txt');
    await git.commit('two');
    expect(await git.showFile(first, 'a.txt')).toBe('one\n');
    expect(await git.showFile('HEAD', 'a.txt')).toBe('two\n');
    expect(await git.showFile(first, 'missing.txt')).toBeUndefined();
    expect(await git.showFile('nope', 'a.txt')).toBeUndefined();
  });

  it('isAncestor, changedFiles and log between two commits', async () => {
    const { dir, git } = await repository();
    await file(dir, 'a.txt', 'a\n');
    await git.add('a.txt');
    const c1 = await git.commit('first');
    await file(dir, 'b.txt', 'b\n');
    await git.add('b.txt');
    const c2 = await git.commit('second: with\ttab');
    await file(dir, 'a.txt', 'a2\n');
    await git.add('a.txt');
    const c3 = await git.commit('third');
    expect(await git.isAncestor(c1, c3)).toBe(true);
    expect(await git.isAncestor(c3, c3)).toBe(true);
    expect(await git.isAncestor(c3, c1)).toBe(false);
    expect((await git.changedFiles(c1, c3)).sort()).toEqual(['a.txt', 'b.txt']);
    expect(await git.changedFiles(c3, c3)).toEqual([]);
    expect(await git.log(c1, c3)).toEqual([`${c3}\tthird`, `${c2}\tsecond: with\ttab`]);
    expect(await git.log(c3, c3)).toEqual([]);
  });

  it('addAllExceptRecords leaves runs and records out', async () => {
    const { dir, git } = await repository();
    await file(dir, 'seed.txt', 's\n');
    await git.add('seed.txt');
    await git.commit('seed');
    await file(dir, 'new.txt', 'n\n');
    await file(dir, '.acadus/runs/r.json', '{}');
    await file(dir, '.acadus/implementations/impl-a-aaaaaa.json', '{}');
    await file(dir, '.acadus/manifest.yaml', 'version: 1\n');
    await git.addAllExceptRecords();
    const staged = (await git.run('diff', '--cached', '--name-only')).out.trim().split('\n').sort();
    expect(staged).toEqual(['.acadus/manifest.yaml', 'new.txt']);
  });

  it('hasStaged is false for a clean index', async () => {
    const { dir, git } = await repository();
    await file(dir, 'a.txt', 'a\n');
    await git.add('a.txt');
    await git.commit('a');
    expect(await git.hasStaged()).toBe(false);
  });

  it('addAll stages everything', async () => {
    const { dir, git } = await repository();
    await file(dir, 'a.txt', 'a\n');
    await file(dir, 'b/c.txt', 'c\n');
    await git.addAll();
    expect(
      (await git.run('diff', '--cached', '--name-only')).out.trim().split('\n').sort(),
    ).toEqual(['a.txt', 'b/c.txt']);
  });

  it('works in a folder with spaces, non-ASCII letters and an astral character in its name', async () => {
    const { dir, git } = await repository(true);
    await file(dir, 'ünï cödé/文件 🧪.txt', 'x\n');
    await git.add('ünï cödé/文件 🧪.txt');
    const id = await git.commit('unicode');
    expect(id).toMatch(/^[0-9a-f]{40}$/);
    expect(await git.showFile(id, 'ünï cödé/文件 🧪.txt')).toBe('x\n');
  });

  it('userEmail is the repository value or the empty string', async () => {
    const { dir, git } = await repository();
    expect(await git.userEmail()).toBe('test@example.org');
    await runner.run({ argv: ['git', 'config', '--unset', 'user.email'], cwd: dir });
    // A global value on the machine running the test may still apply; the call must not throw either way.
    expect(typeof (await git.userEmail())).toBe('string');
  });

  it('runs with prompts off and standard input closed', async () => {
    const fake = new FakeProcessRunner();
    fake.when(['git', 'rev-parse', '--is-inside-work-tree'], { stdout: 'true\n' });
    const git = new GitWork(fake, '/some/dir');
    expect(await git.isRepository()).toBe(true);
    const call = fake.calls[0]!;
    expect(call.env).toEqual({ GIT_TERMINAL_PROMPT: '0' });
    expect(call.cwd).toBe('/some/dir');
    expect(call.timeoutMs).toBe(GIT_TIMEOUT_MS);
    expect(call.stdin).toBeUndefined();
    expect(call.keepStdinOpen).toBeFalsy();
  });

  it('a command that does not finish in time throws with the documented text', async () => {
    const fake = new FakeProcessRunner();
    fake.when(['git', 'status', '**'], { hang: true });
    const git = new GitWork(fake, '/d', { timeoutMs: 30 });
    await expect(git.dirtyPaths()).rejects.toThrow(
      'git status --porcelain=v1 --untracked-files=all did not finish in time',
    );
  });

  it('a missing git is a failure that says it could not start', async () => {
    const fake = new FakeProcessRunner();
    fake.when(['git', '**'], { startError: { code: 'ENOENT', message: 'spawn git ENOENT' } });
    await expect(new GitWork(fake, '/d').head()).rejects.toThrow(
      'git rev-parse --verify -q HEAD could not start: spawn git ENOENT',
    );
  });

  it('a cancelled command is not ok', async () => {
    const fake = new FakeProcessRunner();
    fake.when(['git', '**'], { hang: true });
    const source = new CancellationTokenSource();
    const git = new GitWork(fake, '/d', { token: source.token });
    const pending = git.run('status');
    setTimeout(() => source.cancel(), 20);
    expect((await pending).ok).toBe(false);
  });

  it('a symlinked file is committed as a link', async () => {
    const { dir, git } = await repository();
    await file(dir, 'target.txt', 't\n');
    try {
      await symlink('target.txt', path.join(dir, 'link.txt'));
    } catch {
      return; // Windows without the privilege.
    }
    await git.add('target.txt', 'link.txt');
    const id = await git.commit('link');
    expect((await git.run('ls-tree', id, 'link.txt')).out).toContain('120000');
  });
});
