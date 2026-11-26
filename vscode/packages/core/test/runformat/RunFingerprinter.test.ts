/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument -- the shared fixtures are untyped JSON */
import { mkdir, symlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CancellationTokenSource, CancelledError, operation } from '../../src/contracts';
import { registerGitServices } from '../../src/git';
import type { ArtifactDecl, Producer } from '../../src/model/provenance';
import { NodeFileSystem, SystemClock } from '../../src/node';
import {
  FingerprintDetailsKey,
  registerRunFormatServices,
  RunFingerprinterKey,
} from '../../src/runformat';
import { createTestWorkspace } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';
import { commitAll, git, initRepo, nodeRunner, put } from '../git/gitSupport';
import { applyCaseMtimes, loadCases, producerOf, writeCaseFiles } from './fixtureCases';

const projects = useTempProjects();

function workspaceAt(root: string) {
  return createTestWorkspace({
    root,
    platform: { fs: new NodeFileSystem(), process: nodeRunner, clock: new SystemClock() },
    registrations: [registerRunFormatServices, registerGitServices],
  }).workspace;
}

const bare = { kind: 'bare', identity: 'python=3.12.4' };

function producer(overrides: Partial<Producer> = {}): Producer {
  return {
    id: 'train',
    script: 'scripts/train.py',
    interpreter: '/nope/python',
    inputs: [],
    artifacts: [{ id: 'fig', kind: 'figure', path: 'out/fig.png' }],
    args: [],
    env: {},
    tests: [],
    ...overrides,
  };
}

describe('artifactsWrittenSince (RUN-10)', () => {
  it('keeps the artifacts modified at or after the start, from the shared cases', async () => {
    for (const [name, c] of await loadCases('fingerprint')) {
      if (c['expect'].written === undefined) continue;
      const project = await projects.create();
      await writeCaseFiles(project.dir, c['files']);
      await applyCaseMtimes(project.dir, c['mtimes_ms']);
      const fingerprinter = workspaceAt(project.dir).get(RunFingerprinterKey);
      const wrote = await fingerprinter.artifactsWrittenSince(
        producerOf(c['producer']).artifacts,
        c['run_started_ms'],
      );
      expect(
        wrote.map((a) => a.id),
        name,
      ).toEqual(c['expect'].written);
    }
  });

  it('does not count a folder, a missing file, or a file older than the start', async () => {
    const project = await projects.create();
    await mkdir(path.join(project.dir, 'out'));
    await writeFile(path.join(project.dir, 'old.png'), 'o');
    await utimes(path.join(project.dir, 'old.png'), 1, 1);
    await writeFile(path.join(project.dir, 'new.png'), 'n');
    const artifacts: ArtifactDecl[] = [
      { id: 'dir', kind: 'figure', path: 'out' },
      { id: 'gone', kind: 'figure', path: 'gone.png' },
      { id: 'old', kind: 'figure', path: 'old.png' },
      { id: 'new', kind: 'figure', path: 'new.png' },
    ];
    const fingerprinter = workspaceAt(project.dir).get(RunFingerprinterKey);
    const wrote = await fingerprinter.artifactsWrittenSince(artifacts, Date.now() - 60_000);
    expect(wrote.map((a) => a.id)).toEqual(['new']);
  });

  it('follows a link to a file', async () => {
    const project = await projects.create();
    await writeFile(path.join(project.dir, 'real.png'), 'n');
    await symlink(path.join(project.dir, 'real.png'), path.join(project.dir, 'link.png'));
    const fingerprinter = workspaceAt(project.dir).get(RunFingerprinterKey);
    const wrote = await fingerprinter.artifactsWrittenSince(
      [{ id: 'l', kind: 'figure', path: 'link.png' }],
      0,
    );
    expect(wrote).toHaveLength(1);
  });
});

describe('afterRun fingerprint (RUN-10)', () => {
  async function repoProject(): Promise<string> {
    const project = await projects.create();
    await initRepo(project.dir);
    await put(project.dir, 'scripts/train.py', "print('train')\n");
    await put(project.dir, '.gitignore', 'out/\n');
    await commitAll(project.dir);
    return project.dir;
  }

  it('testRunRecordKeepsTheFingerprintAsItWasAfterTheRun: a clean tree has the full commit and no patch hash', async () => {
    const dir = await repoProject();
    const started = Date.now() - 1000;
    await put(dir, 'out/fig.png', 'png');
    const after = await workspaceAt(dir)
      .get(RunFingerprinterKey)
      .afterRun(producer(), started, bare);
    expect(after).not.toBeNull();
    expect(after!.commit).toBe(await git(dir, 'rev-parse', 'HEAD'));
    expect(after!.commit).toHaveLength(40);
    expect(after!.dirty).toBe(false);
    expect(after!.inGit).toBe(true);
    expect(after!.patchHash).toBeNull();
    expect(after!.repoRoot).toBeNull();
    expect(after!.inputsHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(Object.keys(after!.outputsHash)).toEqual(['fig']);
    expect(after!.producedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  });

  it('testOnlyOutputsModifiedSinceTheRunStartedCount', async () => {
    const dir = await repoProject();
    await put(dir, 'out/old.png', 'old');
    await utimes(path.join(dir, 'out/old.png'), 1000, 1000);
    const started = Date.now() - 500;
    await put(dir, 'out/new.png', 'new');
    const p = producer({
      artifacts: [
        { id: 'old', kind: 'figure', path: 'out/old.png' },
        { id: 'new', kind: 'figure', path: 'out/new.png' },
        { id: 'gone', kind: 'figure', path: 'out/gone.png' },
      ],
    });
    const after = await workspaceAt(dir).get(RunFingerprinterKey).afterRun(p, started, bare);
    expect(Object.keys(after!.outputsHash)).toEqual(['new']);
  });

  it('testDirtyRunRecordsThePatchHashAndACleanOneDoesNot: an untracked script is dirty', async () => {
    const dir = await repoProject();
    await put(dir, 'scripts/new.py', 'print(2)\n');
    const fingerprinter = workspaceAt(dir).get(RunFingerprinterKey);
    const dirty = await fingerprinter.afterRun(producer({ script: 'scripts/new.py' }), 0, bare);
    expect(dirty!.dirty).toBe(true);
    expect(dirty!.patchHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    const clean = await fingerprinter.afterRun(producer(), 0, bare);
    expect(clean!.dirty).toBe(false);
    expect(clean!.patchHash).toBeNull();
  });

  it('counts an input, a glob match and a file argument as own files', async () => {
    const dir = await repoProject();
    await put(dir, 'data/x.csv', '1');
    const fingerprinter = workspaceAt(dir).get(RunFingerprinterKey);
    expect(
      (await fingerprinter.afterRun(producer({ inputs: ['data/x.csv'] }), 0, bare))!.dirty,
    ).toBe(true);
    expect(
      (await fingerprinter.afterRun(producer({ inputs: ['data/*.csv'] }), 0, bare))!.dirty,
    ).toBe(true);
    expect(
      (await fingerprinter.afterRun(producer({ args: ['--n', '3', 'data/x.csv'] }), 0, bare))!
        .dirty,
    ).toBe(true);
    expect((await fingerprinter.afterRun(producer({ args: ['--n', '3'] }), 0, bare))!.dirty).toBe(
      false,
    );
  });

  it('a project outside git has no commit and in_git false', async () => {
    const project = await projects.create();
    await put(project.dir, 'scripts/train.py', 'x');
    const fingerprinter = workspaceAt(project.dir).get(RunFingerprinterKey);
    const after = await fingerprinter.afterRun(producer(), 0, bare);
    // A temporary folder below a repository would be "in git", so skip the claim when the environment does that.
    if (after!.inGit) return;
    expect(after!.commit).toBeNull();
    expect(after!.dirty).toBe(false);
    expect(after!.repoRoot).toBeNull();
  });

  it('names the repository of a script that lies in a nested repository', async () => {
    const dir = await repoProject();
    const inner = path.join(dir, 'tools', 'inner');
    await mkdir(inner, { recursive: true });
    await initRepo(inner);
    await put(inner, 'run.py', '1');
    await commitAll(inner);
    const after = await workspaceAt(dir)
      .get(RunFingerprinterKey)
      .afterRun(producer({ script: 'tools/inner/run.py' }), 0, bare);
    expect(after!.repoRoot).toBe('tools/inner');
    expect(after!.commit).toBe(await git(inner, 'rev-parse', 'HEAD'));
  });

  it('names a repository above the project', async () => {
    const outer = await repoProject();
    const project = path.join(outer, 'paper');
    await put(outer, 'paper/scripts/train.py', 'x');
    await commitAll(outer);
    const after = await workspaceAt(project).get(RunFingerprinterKey).afterRun(producer(), 0, bare);
    // The script's repository is the project's own repository, which is the one above it.
    expect(after!.repoRoot).toBeNull();
    expect(after!.commit).toBe(await git(outer, 'rev-parse', 'HEAD'));
  });

  it('forgets cached hashes first, so a file the script just wrote counts', async () => {
    const dir = await repoProject();
    const workspace = workspaceAt(dir);
    const p = producer({ inputs: ['data/in.txt'] });
    await put(dir, 'data/in.txt', 'aaaa');
    const service = workspace.get(FingerprintDetailsKey);
    const before = await service.inputsHash(p, { environment: bare });
    await put(dir, 'data/in.txt', 'bbbb');
    const after = await workspace.get(RunFingerprinterKey).afterRun(p, 0, bare);
    expect(after!.inputsHash).not.toBe(before);
  });

  it('is null when the hashes cannot be computed, so the record is written without a fingerprint', async () => {
    const dir = await repoProject();
    const after = await workspaceAt(dir)
      .get(RunFingerprinterKey)
      .afterRun(producer({ inputs: ['data/[abc'] }), 0, bare);
    expect(after).toBeNull();
    const badEnvironment = await workspaceAt(dir)
      .get(RunFingerprinterKey)
      .afterRun(producer(), 0, { kind: 'vm', identity: 'x' });
    expect(badEnvironment).toBeNull();
  });

  it('passes cancellation on', async () => {
    const dir = await repoProject();
    const source = new CancellationTokenSource();
    source.cancel();
    await expect(
      workspaceAt(dir)
        .get(RunFingerprinterKey)
        .afterRun(producer(), 0, bare, operation({ token: source.token })),
    ).rejects.toBeInstanceOf(CancelledError);
  });
});
