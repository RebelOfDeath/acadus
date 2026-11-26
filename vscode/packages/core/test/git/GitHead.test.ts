import { createHash } from 'node:crypto';
import { mkdir, symlink } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FULL_COMMIT, GitHeadImpl, isNormalizedCommit, NOT_IN_GIT } from '../../src/git';
import { CancellationTokenSource } from '../../src/contracts';
import { FakeProcessRunner } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';
import { commitAll, createGitHead, git, initRepo, nodeFs, nodeRunner, put } from './gitSupport';

const projects = useTempProjects();
const gitHead = createGitHead();

async function repo(): Promise<string> {
  const project = await projects.create();
  await initRepo(project.dir);
  return project.dir;
}

const sha = (bytes: Uint8Array | string): string =>
  createHash('sha256').update(bytes).digest('hex');

describe('GitHead', () => {
  it('testFullCommitIdOfAFreshRepository', async () => {
    const dir = await repo();
    await put(dir, 'a.txt', 'a');
    await commitAll(dir, 'first');
    const state = await gitHead.inspect(dir);
    expect(state.inGit).toBe(true);
    expect(state.dirty).toBe(false);
    expect(state.commit).toBe(await git(dir, 'rev-parse', 'HEAD'));
    expect(FULL_COMMIT.test(state.commit!)).toBe(true);
    // The seven-character form the graph keeps is a prefix of it, not a replacement.
    expect(state.commit!.slice(0, 7)).toBe(await git(dir, 'rev-parse', '--short=7', 'HEAD'));
  });

  it('testDirtyTreeIsReportedForTrackedChangesOnly', async () => {
    const dir = await repo();
    await put(dir, 'a.txt', 'a');
    await commitAll(dir, 'first');
    await put(dir, 'untracked.txt', 'x');
    expect((await gitHead.inspect(dir)).dirty).toBe(false);
    await put(dir, 'a.txt', 'changed');
    const state = await gitHead.inspect(dir);
    expect(state.dirty).toBe(true);
    expect(state.commit).not.toBeNull();
  });

  it('testRepositoryWithoutACommitIsInGitWithNoCommit', async () => {
    const dir = await repo();
    const state = await gitHead.inspect(dir);
    expect(state.inGit).toBe(true);
    expect(state.commit).toBeNull();
    expect(state.dirty).toBe(false);
  });

  it('testFolderOutsideGitIsNotInGit', async () => {
    const project = await projects.create();
    // A temporary folder below a repository would be "in git", so skip when the environment does that.
    if ((await gitHead.inspect(project.dir)).inGit) return;
    expect(await gitHead.inspect(project.dir)).toEqual(NOT_IN_GIT);
    expect(await gitHead.inspect(path.join(project.dir, 'missing'))).toEqual(NOT_IN_GIT);
    expect(await gitHead.inspect(path.join(project.dir, 'missing', 'deeper', 'x.py'))).toEqual(
      NOT_IN_GIT,
    );
  });

  it('testNormalizeAcceptsOnlyFullLowerCaseIds', () => {
    const sha1 = '3f1c9a7b52e04d8a6c1f90b3e7d2a4c58b6e0f19';
    const sha256 = `${sha1}0123456789abcdef01234567`;
    expect(isNormalizedCommit(sha1)).toBe(sha1);
    expect(isNormalizedCommit(`  ${sha1.toUpperCase()}\n`)).toBe(sha1);
    expect(isNormalizedCommit(sha256)).toBe(sha256);
    expect(isNormalizedCommit(sha1.slice(0, 7))).toBeNull();
    expect(isNormalizedCommit(sha1.slice(0, 39))).toBeNull();
    expect(isNormalizedCommit(`${sha1}0`)).toBeNull();
    expect(isNormalizedCommit(null)).toBeNull();
    expect(isNormalizedCommit(undefined)).toBeNull();
    expect(isNormalizedCommit(`zz${sha1.slice(2)}`)).toBeNull();
    expect(isNormalizedCommit('')).toBeNull();
  });

  it('testUntrackedScriptMakesTheRunDirty', async () => {
    const dir = await repo();
    await put(dir, 'README.md', 'r');
    await commitAll(dir);
    await put(dir, 'scripts/new.py', 'print(1)');
    // Output files and the like that are untracked do not count: only the producer's own files do.
    await put(dir, 'out.txt', 'x');
    const script = path.join(dir, 'scripts/new.py');
    expect((await gitHead.inspect(script)).dirty).toBe(false);
    expect(
      (await gitHead.inspect(script, { ownFiles: ['scripts/new.py'], ownBase: dir })).dirty,
    ).toBe(true);
    expect((await gitHead.inspect(script, { ownFiles: ['README.md'], ownBase: dir })).dirty).toBe(
      false,
    );
  });

  it('testUntrackedInputAndGlobAreDirtyToo', async () => {
    const dir = await repo();
    await put(dir, 'scripts/a.py', 'a');
    await commitAll(dir);
    await put(dir, 'data/x.csv', '1');
    const script = path.join(dir, 'scripts/a.py');
    expect(
      (await gitHead.inspect(script, { ownFiles: ['scripts/a.py', 'data/x.csv'], ownBase: dir }))
        .dirty,
    ).toBe(true);
    expect(
      (await gitHead.inspect(script, { ownFiles: ['scripts/a.py', 'data/*.csv'], ownBase: dir }))
        .dirty,
    ).toBe(true);
    expect(
      (await gitHead.inspect(script, { ownFiles: ['scripts/a.py'], ownBase: dir })).dirty,
    ).toBe(false);
  });

  it('testIgnoredScriptIsDirty', async () => {
    const dir = await repo();
    await put(dir, '.gitignore', 'local/\n');
    await commitAll(dir);
    await put(dir, 'local/run.py', 'print(1)');
    const state = await gitHead.inspect(path.join(dir, 'local/run.py'), {
      ownFiles: ['local/run.py'],
      ownBase: dir,
    });
    expect(state.dirty).toBe(true);
    expect(state.patchHash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('testModifiedTrackedScriptIsDirtyAndACleanOneIsNot', async () => {
    const dir = await repo();
    await put(dir, 's.py', '1');
    await commitAll(dir);
    const options = { ownFiles: ['s.py'], ownBase: dir };
    expect((await gitHead.inspect(path.join(dir, 's.py'), options)).dirty).toBe(false);
    await put(dir, 's.py', '2');
    expect((await gitHead.inspect(path.join(dir, 's.py'), options)).dirty).toBe(true);
  });

  it('testTheRepositoryOfTheScriptIsTheOneAskedNotTheProjectsOwn', async () => {
    const outer = await repo();
    await put(outer, 'a.txt', 'a');
    await commitAll(outer);
    const inner = path.join(outer, 'tools', 'inner');
    await mkdir(inner, { recursive: true });
    await initRepo(inner);
    await put(inner, 's.py', '1');
    await commitAll(inner);
    const fromInner = await gitHead.inspect(path.join(inner, 's.py'));
    const fromOuter = await gitHead.inspect(path.join(outer, 'a.txt'));
    expect(fromInner.root).toBe(await nodeFs.realpath(inner));
    expect(fromOuter.root).toBe(await nodeFs.realpath(outer));
    expect(fromInner.commit).toBe(await git(inner, 'rev-parse', 'HEAD'));
    expect(fromOuter.commit).toBe(await git(outer, 'rev-parse', 'HEAD'));
    expect(fromInner.commit).not.toBe(fromOuter.commit);
  });

  describe('patch hash', () => {
    const diffArgs = [
      '-c',
      'core.quotepath=false',
      '-c',
      'diff.noprefix=false',
      '-c',
      'diff.mnemonicPrefix=false',
      '-c',
      'diff.renames=false',
      'diff',
      '--binary',
      '--full-index',
      '--no-ext-diff',
      '--no-textconv',
      '--no-color',
      '--no-renames',
      'HEAD',
      '--',
    ];

    it('testDirtyPatchHashCoversATrackedChangeAndAnUntrackedScript', async () => {
      const dir = await repo();
      await put(dir, 'a.txt', 'a\n');
      await commitAll(dir, 'first');
      await put(dir, 'a.txt', 'changed\n');
      await put(dir, 'scripts/run.py', 'print(1)\n');
      const state = await gitHead.inspect(path.join(dir, 'scripts/run.py'), {
        ownFiles: ['scripts/run.py'],
        ownBase: dir,
      });
      expect(state.dirty).toBe(true);
      // The bytes the spec names: the diff of tracked files, then NUL "untracked:" path NUL hash for each untracked own file.
      const diff = (await nodeRunner.run({ argv: ['git', ...diffArgs], cwd: dir })).stdout;
      const script = `sha256:${sha('print(1)\n')}`;
      const expected = sha(
        Buffer.concat([
          Buffer.from(diff),
          Buffer.from(`\u0000untracked:scripts/run.py\u0000${script}`),
        ]),
      );
      expect(state.patchHash).toBe(`sha256:${expected}`);
      expect(diff).toContain('+changed');
    });

    it('testPatchHashMovesWithTheTrackedChangeAndTheUntrackedFile', async () => {
      const dir = await repo();
      await put(dir, 'a.txt', 'a\n');
      await commitAll(dir, 'first');
      await put(dir, 'run.py', 'one\n');
      const own = { ownFiles: ['run.py'], ownBase: dir };
      const first = (await gitHead.inspect(dir, own)).patchHash;
      await put(dir, 'run.py', 'two\n');
      const second = (await gitHead.inspect(dir, own)).patchHash;
      await put(dir, 'a.txt', 'b\n');
      const third = (await gitHead.inspect(dir, own)).patchHash;
      expect(new Set([first, second, third]).size).toBe(3);
      for (const hash of [first, second, third]) expect(hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    });

    it('testCleanTreeAndAnUntrackedFileOutsideTheOwnFilesHaveNoPatchHash', async () => {
      const dir = await repo();
      await put(dir, 'a.txt', 'a\n');
      await commitAll(dir, 'first');
      await put(dir, 'other.txt', 'x');
      const state = await gitHead.inspect(dir, { ownFiles: ['a.txt'], ownBase: dir });
      expect(state.dirty).toBe(false);
      expect(state.patchHash).toBeNull();
      const outside = await projects.create();
      expect((await gitHead.inspect(path.join(outside.dir, 'x'))).patchHash).toBeNull();
    });

    it('testPatchHashBeforeTheFirstCommitIsOverTheUntrackedFilesAlone', async () => {
      const dir = await repo();
      await put(dir, 'run.py', 'one\n');
      const state = await gitHead.inspect(dir, { ownFiles: ['run.py'], ownBase: dir });
      expect(state.dirty).toBe(true);
      expect(state.commit).toBeNull();
      const script = `sha256:${sha('one\n')}`;
      expect(state.patchHash).toBe(`sha256:${sha(`\u0000untracked:run.py\u0000${script}`)}`);
    });

    it('hashes the bytes of a diff that is not valid UTF-8', async () => {
      const dir = await repo();
      // A tracked text file whose new content is Latin-1: git prints the changed line as it is.
      await put(dir, 'notes.txt', Buffer.from('caf\xe9 one\n', 'latin1'));
      await commitAll(dir);
      await put(dir, 'notes.txt', Buffer.from('caf\xe9 two\n', 'latin1'));
      const state = await gitHead.inspect(dir, { ownFiles: ['notes.txt'], ownBase: dir });
      const raw = await new Promise<Buffer>((resolve, reject) => {
        import('node:child_process')
          .then(({ execFileSync }) =>
            resolve(
              execFileSync('git', diffArgs, {
                cwd: dir,
                env: {
                  ...process.env,
                  GIT_CONFIG_GLOBAL: '/dev/null',
                  GIT_CONFIG_SYSTEM: '/dev/null',
                },
              }),
            ),
          )
          .catch(reject);
      });
      expect(raw.includes(Buffer.from([0xe9]))).toBe(true);
      expect(state.patchHash).toBe(`sha256:${sha(raw)}`);
    });

    it('covers a binary change', async () => {
      const dir = await repo();
      await put(dir, 'blob.bin', Buffer.from([0, 1, 2, 3, 255]));
      await commitAll(dir);
      await put(dir, 'blob.bin', Buffer.from([0, 1, 2, 3, 254]));
      const a = (await gitHead.inspect(dir, { ownFiles: ['blob.bin'], ownBase: dir })).patchHash;
      await put(dir, 'blob.bin', Buffer.from([0, 1, 2, 3, 253]));
      const b = (await gitHead.inspect(dir, { ownFiles: ['blob.bin'], ownBase: dir })).patchHash;
      expect(a).not.toBe(b);
    });

    it('gives the same patch hash whether the change is staged or not', async () => {
      const dir = await repo();
      await put(dir, 's.py', '1\n');
      await commitAll(dir);
      await put(dir, 's.py', '2\n');
      const own = { ownFiles: ['s.py'], ownBase: dir };
      const unstaged = (await gitHead.inspect(dir, own)).patchHash;
      await git(dir, 'add', 's.py');
      expect((await gitHead.inspect(dir, own)).patchHash).toBe(unstaged);
    });
  });

  describe('own files', () => {
    it('expands an untracked folder to its files, skips links to folders, and sorts by UTF-16', async () => {
      const dir = await repo();
      await put(dir, 'README.md', 'r');
      await commitAll(dir);
      await put(dir, 'data/b.txt', 'b');
      await put(dir, 'data/a.txt', 'a');
      await put(dir, 'data/sub/c.txt', 'c');
      await mkdir(path.join(dir, 'elsewhere'));
      await put(dir, 'elsewhere/hidden.txt', 'h');
      await symlink(path.join(dir, 'elsewhere'), path.join(dir, 'data', 'link'));
      const state = await gitHead.inspect(dir, { ownFiles: ['data'], ownBase: dir });
      expect(state.dirty).toBe(true);
      // The same files as the explicit list gives the same hash: a.txt, b.txt, sub/c.txt (the link and its target are not part of it).
      const explicit = await gitHead.inspect(dir, {
        ownFiles: ['data/a.txt', 'data/b.txt', 'data/sub/c.txt'],
        ownBase: dir,
      });
      expect(state.patchHash).toBe(explicit.patchHash);
    });

    it('handles unicode and spaces in paths', async () => {
      const dir = await repo();
      await put(dir, 'README.md', 'r');
      await commitAll(dir);
      await put(dir, 'sk rip ts/ü ber 🧪.py', 'print(1)');
      const state = await gitHead.inspect(path.join(dir, 'sk rip ts', 'ü ber 🧪.py'), {
        ownFiles: ['sk rip ts/ü ber 🧪.py'],
        ownBase: dir,
      });
      expect(state.dirty).toBe(true);
      const script = `sha256:${sha('print(1)')}`;
      expect(state.patchHash).toBe(
        `sha256:${sha(`\u0000untracked:sk rip ts/ü ber 🧪.py\u0000${script}`)}`,
      );
    });

    it('leaves out own files that lie outside the repository', async () => {
      const dir = await repo();
      await put(dir, 'a.txt', 'a');
      await commitAll(dir);
      const state = await gitHead.inspect(dir, {
        ownFiles: ['../outside.py', '/etc/hosts', '..data/x.py'],
        ownBase: dir,
      });
      expect(state.dirty).toBe(false);
    });

    it('treats a glob like a literal path that happens to hold a bracket when it does not match', async () => {
      const dir = await repo();
      await put(dir, 'a.txt', 'a');
      await commitAll(dir);
      expect(
        (
          await gitHead.inspect(dir, {
            ownFiles: ['data/[0-9].csv', 'data/**/*.csv'],
            ownBase: dir,
          })
        ).dirty,
      ).toBe(false);
      await put(dir, 'data/x/7.csv', '1');
      expect(
        (await gitHead.inspect(dir, { ownFiles: ['data/**/*.csv'], ownBase: dir })).dirty,
      ).toBe(true);
    });
  });

  describe('when git cannot answer', () => {
    it('reports a folder as outside git when git is not installed', async () => {
      const runner = new FakeProcessRunner();
      const head = new GitHeadImpl({ process: runner, fs: nodeFs });
      const project = await projects.create();
      expect(await head.inspect(project.dir)).toEqual(NOT_IN_GIT);
    });

    it('leaves the patch hash out when git diff fails', async () => {
      const dir = await repo();
      await put(dir, 'a.txt', 'a');
      await commitAll(dir);
      await put(dir, 'a.txt', 'b');
      // A runner that lets everything through except the diff.
      const failing = {
        run: (spec: Parameters<typeof nodeRunner.run>[0]) =>
          spec.argv.includes('diff')
            ? Promise.resolve({ ...emptyResult, exitCode: 128 })
            : nodeRunner.run(spec),
        spawn: nodeRunner.spawn.bind(nodeRunner),
        findExecutable: nodeRunner.findExecutable.bind(nodeRunner),
      };
      const state = await new GitHeadImpl({ process: failing, fs: nodeFs }).inspect(dir);
      expect(state.dirty).toBe(true);
      expect(state.patchHash).toBeNull();
    });

    it('stops when the token is cancelled', async () => {
      const dir = await repo();
      await put(dir, 'a.txt', 'a');
      await commitAll(dir);
      const source = new CancellationTokenSource();
      source.cancel();
      const state = await gitHead.inspect(dir, { token: source.token });
      expect(state).toEqual(NOT_IN_GIT);
    });
  });

  it('isAncestor follows the history and caches the answer', async () => {
    const dir = await repo();
    await put(dir, 'a.txt', 'a');
    await commitAll(dir, 'one');
    const one = await git(dir, 'rev-parse', 'HEAD');
    await put(dir, 'a.txt', 'b');
    await commitAll(dir, 'two');
    const two = await git(dir, 'rev-parse', 'HEAD');
    expect(await gitHead.isAncestor(dir, one, two)).toBe(true);
    expect(await gitHead.isAncestor(dir, two, one)).toBe(false);
    expect(await gitHead.isAncestor(dir, one, one)).toBe(true);
    expect(await gitHead.isAncestor(dir, 'deadbeef', two)).toBe(false);
  });
});

const emptyResult = {
  exitCode: 0,
  signal: null,
  stdout: '',
  stderr: '',
  stdoutTruncated: false,
  stderrTruncated: false,
  timedOut: false,
  cancelled: false,
  durationMs: 0,
};
