import { execFile } from 'node:child_process';
import { mkdir, readFile, readlink, symlink, writeFile, stat, rm } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  CancellationTokenSource,
  operation,
  type ProcessResult,
  type ProcessRunner,
  type ProcessSpec,
  type ProvenanceGraphService,
  ProvenanceGraphServiceKey,
  type RunningProcess,
  type ServiceRegistration,
} from '../../src/contracts';
import { NodeEnvironment, NodeProcessRunner } from '../../src/node';
import {
  credentialHelperArgs,
  OVERLEAF_TOKEN_ENV,
  overleafPushBlockedMessage,
  OverleafCredentialsKey,
  OverleafSyncService,
  OverleafSyncServiceKey,
  registerOverleafServices,
} from '../../src/overleaf';
import { useTempProjects } from '../../src/testing/vitest';
import { createRealWorkspace, FakeOverleafRemote, GIT_TEST_ENV, git } from '../helpers/c7Workspace';

vi.setConfig({ testTimeout: 30_000 });

const projects = useTempProjects();

/** A graph with one producer declaring `figures`. */
function graphWith(figures: string[]): ServiceRegistration {
  const graph = {
    graph: () => ({
      producers: [
        {
          id: 'gen',
          script: 'scripts/gen.py',
          interpreter: 'project',
          inputs: [],
          args: [],
          env: {},
          tests: [],
          artifacts: figures.map((p, i) => ({ id: `fig${i}`, kind: 'figure' as const, path: p })),
        },
      ],
      bindings: [],
      fingerprints: {},
    }),
  } as unknown as ProvenanceGraphService;
  return (registry) => registry.register(ProvenanceGraphServiceKey, () => graph);
}

interface SetupOptions {
  seed?: string;
  hostile?: boolean;
  registrations?: ServiceRegistration[];
  process?: (real: ProcessRunner) => ProcessRunner;
  connected?: boolean;
}

async function setup(options: SetupOptions = {}) {
  const project = await projects.create(undefined, { hostileName: options.hostile });
  const remoteDir = await projects.create(undefined, { prefix: 'acadus-remote-' });
  const scratch = await projects.create(undefined, { prefix: 'acadus-scratch-' });
  const remote = await FakeOverleafRemote.create(
    remoteDir.dir,
    scratch.dir,
    options.seed ?? 'seed',
  );
  const env = new NodeEnvironment({ env: GIT_TEST_ENV });
  const real = new NodeProcessRunner(env);
  const { workspace, platform } = createRealWorkspace(project.dir, {
    registrations: [registerOverleafServices, ...(options.registrations ?? [])],
    platform: options.process ? { process: options.process(real) } : undefined,
  });
  await platform.settings.update('acadus.manuscript.root', 'paper/', 'workspace');
  if (options.connected !== false) {
    await platform.settings.update('acadus.overleaf.remoteUrl', remote.url, 'workspace');
  }
  const sync = workspace.get(OverleafSyncServiceKey);
  const paper = (rel: string): string => path.join(project.dir, 'paper', rel);
  const write = async (rel: string, content: string | Uint8Array): Promise<void> => {
    await mkdir(path.dirname(paper(rel)), { recursive: true });
    await writeFile(paper(rel), content);
  };
  const read = (rel: string): Promise<string> => readFile(paper(rel), 'utf8');
  return { project, remote, workspace, platform, sync, paper, write, read, scratch };
}

describe('OverleafSyncService pull and push', () => {
  it('testPullImportsRemoteFile', async () => {
    const t = await setup();
    const result = await t.sync.pull();
    expect(result.success).toBe(true);
    expect(result.conflicts).toEqual([]);
    expect(result.changedFiles).toEqual(['main.tex']);
    expect(await t.read('main.tex')).toBe('seed');
    expect(t.platform.state.get('acadus.overleaf.lastSyncedCommit')).not.toBe('');
  });

  it('testPushSendsLocalChangesToRemote', async () => {
    const t = await setup();
    await t.sync.pull();
    await t.write('main.tex', 'local edit');
    const result = await t.sync.push();
    expect(result.success).toBe(true);
    expect(result.conflicts).toEqual([]);
    expect(await t.remote.read('main.tex')).toBe('local edit');
  });

  it('commits as Acadus with the message Acadus sync, and a second push without change makes no commit', async () => {
    const t = await setup();
    await t.sync.pull();
    await t.write('main.tex', 'local edit');
    await t.sync.push();
    const first = await t.remote.log();
    expect(first[0]).toBe('Acadus|acadus@local|Acadus sync');
    const again = await t.sync.push();
    expect(again.success).toBe(true);
    expect(again.changedFiles).toEqual([]);
    expect(await t.remote.log()).toEqual(first);
  });

  it('testPullImportsNestedMultiFileStructureFromRemote', async () => {
    const t = await setup();
    await t.remote.commit({ 'sections/intro.tex': '\\section{Intro}' });
    await t.remote.commit({ 'sections/method.tex': '\\section{Method}' });
    const result = await t.sync.pull();
    expect(result.success).toBe(true);
    expect(result.conflicts).toEqual([]);
    expect(await t.read('main.tex')).toBe('seed');
    expect(await t.read('sections/intro.tex')).toBe('\\section{Intro}');
    expect(await t.read('sections/method.tex')).toBe('\\section{Method}');
  });

  it('testPushCreatesNewLocalFileOnRemote', async () => {
    const t = await setup();
    await t.sync.pull();
    await t.write('sections/intro.tex', 'intro content');
    const result = await t.sync.push();
    expect(result.success).toBe(true);
    expect(await t.remote.read('sections/intro.tex')).toBe('intro content');
  });

  it('testPullAppliesRemoteOnlyChangeWithoutTouchingUnrelatedLocalEdit', async () => {
    const t = await setup();
    await t.sync.pull();
    await t.remote.commit({ 'main.tex': 'remote-only change' });
    await t.write('notes.tex', 'my scratch notes');
    const result = await t.sync.pull();
    expect(result.success).toBe(true);
    expect(result.conflicts).toEqual([]);
    expect(await t.read('main.tex')).toBe('remote-only change');
    expect(await t.read('notes.tex')).toBe('my scratch notes');
  });

  it('deletes a local file that was deleted on the remote', async () => {
    const t = await setup();
    await t.remote.commit({ 'extra.tex': 'x' });
    await t.sync.pull();
    expect(await t.read('extra.tex')).toBe('x');
    await t.remote.commit({ 'extra.tex': null });
    const result = await t.sync.pull();
    expect(result.changedFiles).toEqual(['extra.tex']);
    await expect(stat(t.paper('extra.tex'))).rejects.toThrow();
  });

  it('copies a binary file from the remote byte for byte', async () => {
    const t = await setup();
    const bytes = Buffer.from([0, 255, 254, 1, 2, 0xc3, 0x28, 10, 13, 0]);
    await t.remote.commit({ 'figures/blob.bin': bytes });
    await t.sync.pull();
    expect((await readFile(t.paper('figures/blob.bin'))).equals(bytes)).toBe(true);
  });

  it('keeps CRLF line endings and non-ASCII text through a pull and a push', async () => {
    const t = await setup();
    await t.sync.pull();
    const text = '\\section{Überblick}\r\nzweite Zeile 😀\r\n';
    await t.write('main.tex', text);
    expect((await t.sync.push()).success).toBe(true);
    expect(await t.remote.read('main.tex')).toBe(text);
    await t.remote.commit({ 'main.tex': text + 'more\r\n' });
    await t.sync.pull();
    expect(await t.read('main.tex')).toBe(text + 'more\r\n');
  });

  it('works in a project folder with spaces and non-ASCII characters', async () => {
    const t = await setup({ hostile: true });
    expect((await t.sync.pull()).success).toBe(true);
    await t.write('main.tex', 'local edit');
    expect((await t.sync.push()).success).toBe(true);
    expect(await t.remote.read('main.tex')).toBe('local edit');
  });

  it('first sync: a remote-only file is copied, a local-only file is left, a differing file conflicts', async () => {
    const t = await setup();
    await t.write('main.tex', 'local main');
    await t.write('only-local.tex', 'local');
    await t.remote.commit({ 'only-remote.tex': 'remote' });
    const result = await t.sync.pull();
    expect(result.changedFiles).toEqual(['only-remote.tex']);
    expect(result.conflicts.map((c) => c.path)).toEqual(['main.tex']);
    expect(await t.read('only-local.tex')).toBe('local');
  });

  it('reports failures as results with the right messages', async () => {
    const t = await setup({ connected: false });
    expect(await t.sync.pull()).toEqual({
      success: false,
      changedFiles: [],
      conflicts: [],
      error: 'Overleaf is not connected',
    });
    expect((await t.sync.push()).error).toBe('Overleaf is not connected');
  });

  it('a missing git program is a failed result, not an exception', async () => {
    const project = await projects.create();
    const env = new NodeEnvironment({ env: { PATH: '' } });
    const { workspace, platform } = createRealWorkspace(project.dir, {
      registrations: [registerOverleafServices],
      env: { PATH: '' },
      platform: { process: new NodeProcessRunner(env), env },
    });
    await platform.settings.update('acadus.overleaf.remoteUrl', 'file:///nowhere', 'workspace');
    const result = await workspace.get(OverleafSyncServiceKey).pull();
    expect(result.success).toBe(false);
    expect(result.error).toContain('git init failed');
  });

  it('a failing remote is a failed result with git output', async () => {
    const t = await setup();
    await t.platform.settings.update(
      'acadus.overleaf.remoteUrl',
      `file://${t.project.dir}/nope`,
      'workspace',
    );
    const result = await t.sync.pull();
    expect(result.success).toBe(false);
    expect(result.error).toMatch(
      /^git fetch file:\/\/.* main:refs\/remotes\/origin\/main --force failed: /,
    );
  });

  it('serializes overlapping pulls and pushes', async () => {
    const t = await setup();
    const results = await Promise.all([t.sync.pull(), t.sync.pull(), t.sync.pull()]);
    expect(results.every((r) => r.success)).toBe(true);
    expect(t.sync.isBusy()).toBe(false);
    await t.write('main.tex', 'edit');
    const [a, b] = await Promise.all([t.sync.push(), t.sync.pull()]);
    expect(a.success && b.success).toBe(true);
    expect(await t.remote.read('main.tex')).toBe('edit');
  });

  it('is busy while a call runs', async () => {
    const t = await setup();
    const running = t.sync.pull();
    expect(t.sync.isBusy()).toBe(true);
    await running;
    expect(t.sync.isBusy()).toBe(false);
  });

  it('a cancelled operation ends as a failed result', async () => {
    const t = await setup();
    const source = new CancellationTokenSource();
    source.cancel();
    const result = await t.sync.pull(operation({ token: source.token }));
    expect(result.success).toBe(false);
    expect(result.error).toBe('The Overleaf sync was cancelled.');
  });

  it('reports the progress texts', async () => {
    const t = await setup();
    const messages: (string | undefined)[] = [];
    await t.sync.pull(operation({ progress: { report: (s) => messages.push(s.message) } }));
    await t.sync.push(operation({ progress: { report: (s) => messages.push(s.message) } }));
    expect(messages).toEqual(['Pulling from Overleaf...', 'Pushing to Overleaf...']);
  });
});

describe('the project records stay off Overleaf', () => {
  const comment = '.acadus/comments/t1/t1.json';

  /** A project whose manuscript is the project folder itself. */
  async function rootManuscript() {
    const t = await setup();
    await t.platform.settings.update('acadus.manuscript.root', '.', 'workspace');
    await mkdir(path.join(t.project.dir, path.dirname(comment)), { recursive: true });
    await writeFile(path.join(t.project.dir, comment), '{}');
    await writeFile(path.join(t.project.dir, 'notes.tex'), 'mine');
    return t;
  }

  it('does not push .acadus/, comments among it', async () => {
    const t = await rootManuscript();
    await t.sync.pull();
    expect((await t.sync.push()).success).toBe(true);
    expect(await t.remote.read('notes.tex')).toBe('mine');
    expect(await t.remote.read(comment)).toBeUndefined();
  });

  it('does not pull .acadus/ from Overleaf, and takes it off with the next push', async () => {
    const t = await rootManuscript();
    await t.remote.commit({ '.acadus/comments/t2/t2.json': '{}' });
    await t.sync.pull();
    await expect(stat(path.join(t.project.dir, '.acadus/comments/t2/t2.json'))).rejects.toThrow();
    expect((await t.sync.push()).success).toBe(true);
    expect(await t.remote.read('.acadus/comments/t2/t2.json')).toBeUndefined();
    expect(await readFile(path.join(t.project.dir, comment), 'utf8')).toBe('{}');
  });
});

describe('conflicts (OVL-11)', () => {
  async function conflicted() {
    const t = await setup();
    await t.sync.pull(); // establishes the base at "seed"
    await t.remote.commit({ 'main.tex': 'remote change' });
    await t.write('main.tex', 'local change');
    return t;
  }

  it('testConflictDetectedWhenBothSidesChangeSameFile', async () => {
    const t = await conflicted();
    const result = await t.sync.pull();
    expect(result.success).toBe(true);
    expect(result.conflicts).toEqual([
      { path: 'main.tex', localContent: 'local change', remoteContent: 'remote change' },
    ]);
    // Left untouched, not silently overwritten.
    expect(await t.read('main.tex')).toBe('local change');
  });

  it('reports an absent side as null', async () => {
    const t = await setup();
    await t.remote.commit({ 'a.tex': 'a' });
    await t.sync.pull();
    await t.remote.commit({ 'a.tex': 'a remote' });
    await rm(t.paper('a.tex'));
    const result = await t.sync.pull();
    expect(result.conflicts).toEqual([
      { path: 'a.tex', localContent: null, remoteContent: 'a remote' },
    ]);
  });

  it('FIXED: the last synced commit does not advance while a conflict is unresolved', async () => {
    const t = await conflicted();
    const before = t.platform.state.get('acadus.overleaf.lastSyncedCommit');
    await t.sync.pull();
    expect(t.platform.state.get('acadus.overleaf.lastSyncedCommit')).toBe(before);
    // Still a conflict on the next pull, and the local file is untouched.
    const second = await t.sync.pull();
    expect(second.conflicts.map((c) => c.path)).toEqual(['main.tex']);
    expect(await t.read('main.tex')).toBe('local change');
  });

  it('FIXED: a push after a pull that found conflicts cannot overwrite the Overleaf edit', async () => {
    const t = await conflicted();
    const pulled = await t.sync.pull(); // for example the automatic pull, which shows nothing
    expect(pulled.conflicts).toHaveLength(1);
    const pushed = await t.sync.push();
    expect(pushed.success).toBe(true);
    expect(pushed.conflicts.map((c) => c.path)).toEqual(['main.tex']);
    expect(await t.remote.read('main.tex')).toBe('remote change');
    // And again: pushing stays blocked until the conflict is resolved.
    expect((await t.sync.push()).conflicts).toHaveLength(1);
    expect(await t.remote.read('main.tex')).toBe('remote change');
  });

  it('a refused push says why and names the action that reopens the review', async () => {
    const t = await conflicted();
    const pushed = await t.sync.push();
    const message = overleafPushBlockedMessage(pushed.conflicts);
    expect(message).toBe(
      'Nothing was pushed: 1 file changed both here and on Overleaf (main.tex). ' +
        'Run "Acadus: Pull from Overleaf" to review and resolve the conflict, then push again. ' +
        'Agents resolve them with acadus_overleaf_resolve_conflicts.',
    );
    expect(t.platform.log.entries.some((e) => e.message === message)).toBe(true);
    const many = overleafPushBlockedMessage(
      Array.from({ length: 7 }, (_, i) => ({ path: `f${i}.tex` })),
    );
    expect(many).toContain(
      '7 files changed both here and on Overleaf (f0.tex, f1.tex, f2.tex, f3.tex, f4.tex, and 2 more)',
    );
    expect(many).toContain('resolve the conflicts, then');
  });

  it('testKeepLocalResolutionStopsReconflictingOnNextPull (keep local recorded through the resolution)', async () => {
    const t = await conflicted();
    const first = await t.sync.pull();
    expect(first.conflicts).toHaveLength(1);
    const rejected = await t.sync.applyConflictResolutions(
      new Map([['main.tex', first.conflicts[0]!.localContent]]),
    );
    expect(rejected).toEqual([]);
    const second = await t.sync.pull();
    expect(second.success).toBe(true);
    expect(second.conflicts).toEqual([]);
    expect(await t.read('main.tex')).toBe('local change');
  });

  it('testKeepLocalResolutionActuallyReachesRemoteOnNextPush', async () => {
    const t = await conflicted();
    const first = await t.sync.push();
    expect(first.success).toBe(true);
    expect(first.conflicts).toHaveLength(1);
    expect(await t.remote.read('main.tex')).toBe('remote change'); // not clobbered by the aborted push

    await t.sync.applyConflictResolutions({ 'main.tex': first.conflicts[0]!.localContent });
    const second = await t.sync.push();
    expect(second.success).toBe(true);
    expect(second.conflicts).toEqual([]);
    expect(await t.remote.read('main.tex')).toBe('local change');
  });

  it('taking the Overleaf version resolves the conflict and the next push sends nothing new', async () => {
    const t = await conflicted();
    const first = await t.sync.pull();
    await t.sync.applyConflictResolutions({ 'main.tex': first.conflicts[0]!.remoteContent });
    expect(await t.read('main.tex')).toBe('remote change');
    const pushed = await t.sync.push();
    expect(pushed.conflicts).toEqual([]);
    expect(await t.remote.read('main.tex')).toBe('remote change');
  });

  it('a custom resolution is written and pushed', async () => {
    const t = await conflicted();
    await t.sync.pull();
    await t.sync.applyConflictResolutions({ 'main.tex': 'merged by hand' });
    expect((await t.sync.pull()).conflicts).toEqual([]);
    expect((await t.sync.push()).success).toBe(true);
    expect(await t.remote.read('main.tex')).toBe('merged by hand');
  });

  it('a delete resolution removes the local file and the next push removes it on Overleaf', async () => {
    const t = await conflicted();
    await t.sync.pull();
    await t.sync.applyConflictResolutions({ 'main.tex': null });
    await expect(stat(t.paper('main.tex'))).rejects.toThrow();
    const pushed = await t.sync.push();
    expect(pushed.conflicts).toEqual([]);
    expect(await t.remote.read('main.tex')).toBeUndefined();
  });

  it('with several conflicts, a partial resolution keeps the rest open and does not re-flag the resolved one', async () => {
    const t = await setup();
    await t.remote.commit({ 'a.tex': 'a0', 'b.tex': 'b0' });
    await t.sync.pull();
    await t.remote.commit({ 'a.tex': 'a remote', 'b.tex': 'b remote' });
    await t.write('a.tex', 'a local');
    await t.write('b.tex', 'b local');
    const first = await t.sync.pull();
    expect(first.conflicts.map((c) => c.path)).toEqual(['a.tex', 'b.tex']);

    await t.sync.applyConflictResolutions({ 'a.tex': 'a merged' });
    const second = await t.sync.pull();
    expect(second.conflicts.map((c) => c.path)).toEqual(['b.tex']);
    expect((await t.sync.push()).conflicts.map((c) => c.path)).toEqual(['b.tex']);
    expect(await t.remote.read('a.tex')).toBe('a remote');

    await t.sync.applyConflictResolutions({ 'b.tex': 'b local' });
    const done = await t.sync.push();
    expect(done.conflicts).toEqual([]);
    expect(await t.remote.read('a.tex')).toBe('a merged');
    expect(await t.remote.read('b.tex')).toBe('b local');
  });

  it('a new remote edit after a resolution is a new conflict, not hidden', async () => {
    const t = await conflicted();
    await t.sync.pull();
    await t.sync.applyConflictResolutions({ 'main.tex': 'resolved' });
    await t.remote.commit({ 'main.tex': 'another remote edit' });
    await t.write('main.tex', 'resolved and edited locally');
    const result = await t.sync.pull();
    expect(result.conflicts.map((c) => c.path)).toEqual(['main.tex']);
  });

  it('a discarded review leaves the conflicts open', async () => {
    const t = await conflicted();
    const pulled = await t.sync.pull();
    t.platform.prompts.willReview(undefined);
    expect(await t.sync.reviewConflicts(pulled.conflicts)).toBeUndefined();
    expect((await t.sync.pull()).conflicts).toHaveLength(1);
    expect(await t.read('main.tex')).toBe('local change');
  });

  it('the review request holds the local text as current and the Overleaf text as incoming', async () => {
    const t = await conflicted();
    const pulled = await t.sync.pull();
    const request = OverleafSyncService.conflictReview(pulled.conflicts);
    expect(request.files).toEqual([
      { path: 'main.tex', current: 'local change', incoming: 'remote change' },
    ]);
  });

  it('writes the contents the review returns and resolves the conflicts', async () => {
    const t = await conflicted();
    const pulled = await t.sync.pull();
    t.platform.prompts.willReview({
      files: [{ path: 'main.tex', content: 'accepted mix', hunks: [], accepted: true }],
    });
    expect(await t.sync.reviewConflicts(pulled.conflicts)).toEqual([]);
    expect(await t.read('main.tex')).toBe('accepted mix');
    expect((await t.sync.pull()).conflicts).toEqual([]);
  });
});

describe('FIXED: a push never overwrites Overleaf changes that were not reviewed (no base)', () => {
  const blocked = (paths: string[]) => paths.map((path) => ({ path }));

  it('first sync: pull reports the difference, and a push right after sends nothing', async () => {
    const t = await setup();
    await t.write('main.tex', 'local main');
    const pulled = await t.sync.pull();
    expect(pulled.conflicts.map((c) => c.path)).toEqual(['main.tex']);
    expect(t.platform.state.get('acadus.overleaf.lastSyncedCommit')).toBe('');
    const pushed = await t.sync.push();
    expect(pushed.success).toBe(true);
    expect(pushed.conflicts.map((c) => c.path)).toEqual(['main.tex']);
    expect(overleafPushBlockedMessage(blocked(pushed.conflicts.map((c) => c.path)))).toContain(
      'Nothing was pushed',
    );
    expect(await t.remote.read('main.tex')).toBe('seed');
    // And again, and after a pull again: still blocked.
    expect((await t.sync.push()).conflicts).toHaveLength(1);
    await t.sync.pull();
    expect((await t.sync.push()).conflicts).toHaveLength(1);
    expect(await t.remote.read('main.tex')).toBe('seed');
    expect(await t.read('main.tex')).toBe('local main');
  });

  it('first sync: a push without any pull is blocked the same way', async () => {
    const t = await setup();
    await t.write('main.tex', 'local main');
    const pushed = await t.sync.push();
    expect(pushed.conflicts.map((c) => c.path)).toEqual(['main.tex']);
    expect(await t.remote.read('main.tex')).toBe('seed');
    expect((await t.sync.push()).conflicts).toHaveLength(1);
    expect(await t.remote.read('main.tex')).toBe('seed');
  });

  it('stays blocked after a restart (a new service over the same shadow clone and an empty state)', async () => {
    const t = await setup();
    await t.write('main.tex', 'local main');
    await t.sync.pull();
    const restarted = new OverleafSyncService(t.workspace);
    expect((await restarted.push()).conflicts.map((c) => c.path)).toEqual(['main.tex']);
    expect(await t.remote.read('main.tex')).toBe('seed');
  });

  it('push after a resolved review goes through, and the mark is gone', async () => {
    const t = await setup();
    await t.write('main.tex', 'local main');
    const pulled = await t.sync.pull();
    t.platform.prompts.willReview({
      files: [{ path: 'main.tex', content: 'merged', hunks: [], accepted: true }],
    });
    expect(await t.sync.reviewConflicts(pulled.conflicts)).toEqual([]);
    const pushed = await t.sync.push();
    expect(pushed.conflicts).toEqual([]);
    expect(await t.remote.read('main.tex')).toBe('merged');
    expect(t.platform.state.get('acadus.overleaf.lastSyncedCommit')).toBe(await t.remote.head());
    await expect(
      stat(path.join(t.project.dir, '.acadus/overleaf-shadow/.git/acadus-conflicts-open')),
    ).rejects.toThrow();
  });

  it('first sync without a difference still syncs: a local-only file is pushed', async () => {
    const t = await setup();
    await t.write('main.tex', 'seed');
    await t.write('new.tex', 'new');
    const pushed = await t.sync.push();
    expect(pushed.conflicts).toEqual([]);
    expect(await t.remote.read('new.tex')).toBe('new');
  });
});

describe('push retries', () => {
  class RacingRunner implements ProcessRunner {
    raced = false;
    constructor(
      private readonly real: ProcessRunner,
      private readonly race: () => Promise<void>,
      private readonly times = 1,
    ) {}
    private count = 0;
    async run(spec: ProcessSpec): Promise<ProcessResult> {
      if (
        spec.argv.includes('push') &&
        spec.argv.includes('HEAD:main') &&
        this.count < this.times
      ) {
        this.count += 1;
        this.raced = true;
        await this.race();
      }
      return await this.real.run(spec);
    }
    spawn(spec: ProcessSpec): RunningProcess {
      return this.real.spawn(spec);
    }
    findExecutable(name: string, options?: Parameters<ProcessRunner['findExecutable']>[1]) {
      return this.real.findExecutable(name, options);
    }
  }

  it('testPushRetriesAfterConcurrentCollaboratorPush', async () => {
    let racing: RacingRunner | undefined;
    const ref: { remote?: FakeOverleafRemote } = {};
    const t = await setup({
      process: (real) => {
        racing = new RacingRunner(real, async () => {
          await ref.remote!.commit({ 'sections/other.tex': 'collaborator addition' });
        });
        return racing;
      },
    });
    ref.remote = t.remote;
    await t.sync.pull();
    await t.write('main.tex', 'local edit');
    const result = await t.sync.push();
    expect(result.success).toBe(true);
    expect(result.conflicts).toEqual([]);
    expect(racing!.raced).toBe(true);
    expect(await t.remote.read('main.tex')).toBe('local edit');
    expect(await t.remote.read('sections/other.tex')).toBe('collaborator addition');
  });

  it('gives up after three rejected attempts with the collaborator message', async () => {
    const ref: { remote?: FakeOverleafRemote } = {};
    let n = 0;
    const t = await setup({
      process: (real) =>
        new RacingRunner(
          real,
          async () => {
            n += 1;
            await ref.remote!.commit({ [`race${n}.tex`]: 'x' });
          },
          3,
        ),
    });
    ref.remote = t.remote;
    await t.sync.pull();
    await t.write('main.tex', 'local edit');
    const result = await t.sync.push();
    expect(result.success).toBe(false);
    expect(result.error).toBe(
      "A collaborator pushed to Overleaf while this push was in progress, and retrying didn't resolve it. Please try Push again.",
    );
    expect(n).toBe(3);
  });
});

describe('what is synced', () => {
  it('testPushExcludesLatexBuildArtifacts', async () => {
    const t = await setup();
    await t.sync.pull();
    await t.write('main.tex', '\\documentclass{article}');
    for (const name of [
      'main.pdf',
      'main.aux',
      'main.log',
      'main.fls',
      'main.fdb_latexmk',
      'main.synctex.gz',
      'main.out',
      'main.toc',
      'main.lof',
      'main.lot',
      'main.bbl',
      'main.blg',
      'main.bcf',
      'main.run.xml',
      'main.nav',
      'main.snm',
      'main.vrb',
      'UPPER.AUX',
    ]) {
      await t.write(name, 'junk');
    }
    await t.write('fig.pdf', 'figure');
    const result = await t.sync.push();
    expect(result.success).toBe(true);
    expect(await t.remote.read('main.tex')).toBe('\\documentclass{article}');
    for (const name of [
      'main.pdf',
      'main.aux',
      'main.log',
      'main.fls',
      'main.fdb_latexmk',
      'main.synctex.gz',
      'UPPER.AUX',
      'main.run.xml',
    ]) {
      expect(await t.remote.read(name), name).toBeUndefined();
    }
    // A figure PDF without a same-named .tex stays.
    expect(await t.remote.read('fig.pdf')).toBe('figure');
  });

  it('an excluded file that exists on Overleaf is removed by the next push', async () => {
    const t = await setup();
    await t.remote.commit({ 'main.aux': 'on overleaf' });
    await t.sync.pull();
    await t.write('main.aux', 'local');
    await t.sync.push();
    expect(await t.remote.read('main.aux')).toBeUndefined();
  });

  it('testPushIncludesGeneratedValuesFileAndFigureArtifactsOutsideManuscriptRoot', async () => {
    const t = await setup({
      registrations: [graphWith(['figures/diagram.pdf', 'figures/missing.pdf'])],
    });
    await writeFile(path.join(t.project.dir, 'acadus-values.tex'), '\\newcommand{\\acc}{99\\%}');
    await mkdir(path.join(t.project.dir, 'figures'), { recursive: true });
    await writeFile(path.join(t.project.dir, 'figures/diagram.pdf'), 'fake figure bytes');
    await t.sync.pull();
    await t.write('main.tex', '\\includegraphics{../figures/diagram.pdf}');
    const result = await t.sync.push();
    expect(result.success).toBe(true);
    expect(result.conflicts).toEqual([]);
    expect(await t.sync.syncRootDir()).toBe(t.project.dir);
    // main.tex is pushed nested under paper/, so its ../figures/ reference can resolve on Overleaf.
    expect(await t.remote.read('paper/main.tex')).toBe('\\includegraphics{../figures/diagram.pdf}');
    expect(await t.remote.read('acadus-values.tex')).toBe('\\newcommand{\\acc}{99\\%}');
    expect(await t.remote.read('figures/diagram.pdf')).toBe('fake figure bytes');
    expect(await t.remote.read('figures/missing.pdf')).toBeUndefined();
  });

  it('keeps the sync root at the manuscript folder when the values file lives inside it', async () => {
    const t = await setup();
    await t.platform.settings.update(
      'acadus.latex.generatedValuesPath',
      'paper/acadus-values.tex',
      'workspace',
    );
    await t.write('acadus-values.tex', 'values');
    expect(await t.sync.syncRootDir()).toBe(path.join(t.project.dir, 'paper'));
    await t.sync.pull();
    await t.sync.push();
    expect(await t.remote.read('acadus-values.tex')).toBe('values');
  });

  it('keeps the sync root at the manuscript folder when no extra file exists', async () => {
    const t = await setup({ registrations: [graphWith(['figures/none.pdf'])] });
    expect(await t.sync.syncRootDir()).toBe(path.join(t.project.dir, 'paper'));
  });

  it('syncs a manuscript folder that does not exist yet by creating it on the first pull', async () => {
    const t = await setup();
    await expect(stat(t.paper('main.tex'))).rejects.toThrow();
    await t.sync.pull();
    expect(await t.read('main.tex')).toBe('seed');
  });

  it('does not follow a link to a folder (no loop), and syncs a link to a file as that file', async () => {
    const t = await setup();
    await t.sync.pull();
    await t.write('real.tex', 'real');
    await mkdir(t.paper('sub'), { recursive: true });
    await symlink(t.paper('sub'), t.paper('sub/loop'));
    await symlink(t.paper('real.tex'), t.paper('link.tex'));
    const result = await t.sync.push();
    expect(result.success).toBe(true);
    expect(await t.remote.read('link.tex')).toBe('real');
    expect((await t.remote.files()).filter((f) => f.includes('loop'))).toEqual([]);
  });

  it('does not enter .git folders inside the manuscript', async () => {
    const t = await setup();
    await t.sync.pull();
    await t.write('.git/config', 'secret');
    await t.write('sub/.git/HEAD', 'x');
    await t.sync.push();
    expect((await t.remote.files()).filter((f) => f.includes('.git'))).toEqual([]);
  });
});

describe('applyConflictResolutions', () => {
  it('writes content, creates folders and deletes for null', async () => {
    const t = await setup();
    await t.write('old.tex', 'old');
    const rejected = await t.sync.applyConflictResolutions({
      'main.tex': 'edited text',
      'deep/er/new.tex': 'new',
      'old.tex': null,
    });
    expect(rejected).toEqual([]);
    expect(await t.read('main.tex')).toBe('edited text');
    expect(await t.read('deep/er/new.tex')).toBe('new');
    await expect(stat(t.paper('old.tex'))).rejects.toThrow();
  });

  it('refuses a path that leaves the sync root and reports it', async () => {
    const t = await setup();
    const rejected = await t.sync.applyConflictResolutions({
      '../../outside.txt': 'x',
      '../paper-sibling/y.txt': 'y',
      'ok.tex': 'fine',
    });
    expect(rejected).toEqual(['../../outside.txt', '../paper-sibling/y.txt']);
    await expect(stat(path.join(t.project.dir, '..', 'outside.txt'))).rejects.toThrow();
    expect(await t.read('ok.tex')).toBe('fine');
  });

  it('refuses a path that goes through a symbolic link out of the sync root', async () => {
    const t = await setup();
    const outside = await projects.create(undefined, { prefix: 'acadus-outside-' });
    await mkdir(t.paper('.'), { recursive: true });
    await symlink(outside.dir, t.paper('link'));
    expect(await readlink(t.paper('link'))).toBe(outside.dir);
    const rejected = await t.sync.applyConflictResolutions({ 'link/escape.txt': 'x' });
    expect(rejected).toEqual(['link/escape.txt']);
    await expect(stat(path.join(outside.dir, 'escape.txt'))).rejects.toThrow();
  });

  it('refuses the sync root itself', async () => {
    const t = await setup();
    expect(await t.sync.applyConflictResolutions({ '.': 'x', '': 'y' })).toEqual(['.', '']);
  });

  it('treats an absolute path as relative to the sync root, like the Kotlin File constructor', async () => {
    const t = await setup();
    const rejected = await t.sync.applyConflictResolutions({ '/abs.tex': 'x' });
    expect(rejected).toEqual([]);
    expect(await t.read('abs.tex')).toBe('x');
  });

  it('tolerates deleting a file that does not exist', async () => {
    const t = await setup();
    expect(await t.sync.applyConflictResolutions({ 'gone.tex': null })).toEqual([]);
  });
});

describe('ensureShadowIgnored', () => {
  const entry = '.acadus/overleaf-shadow/';

  it('creates the file when missing, with only the entry', async () => {
    const t = await setup();
    await t.sync.ensureShadowIgnored();
    expect(await readFile(path.join(t.project.dir, '.gitignore'), 'utf8')).toBe(`${entry}\n`);
  });

  it('appends after the existing text with a newline, and not twice', async () => {
    const t = await setup();
    await writeFile(path.join(t.project.dir, '.gitignore'), 'node_modules/\n');
    await t.sync.ensureShadowIgnored();
    await t.sync.ensureShadowIgnored();
    expect(await readFile(path.join(t.project.dir, '.gitignore'), 'utf8')).toBe(
      `node_modules/\n\n${entry}\n`,
    );
  });

  it('counts a commented-out entry as present, as the Kotlin code does', async () => {
    const t = await setup();
    await writeFile(path.join(t.project.dir, '.gitignore'), `# ${entry}\n`);
    await t.sync.ensureShadowIgnored();
    expect(await readFile(path.join(t.project.dir, '.gitignore'), 'utf8')).toBe(`# ${entry}\n`);
  });

  it('writes only the entry into a blank file', async () => {
    const t = await setup();
    await writeFile(path.join(t.project.dir, '.gitignore'), '  \n');
    await t.sync.ensureShadowIgnored();
    expect(await readFile(path.join(t.project.dir, '.gitignore'), 'utf8')).toBe(`${entry}\n`);
  });
});

describe('base commit recovery (decision L2)', () => {
  it('uses the HEAD of the shadow clone as the base when VS Code has none stored', async () => {
    const t = await setup();
    await t.sync.pull(); // plugin-style state: the shadow clone is at the synced tip
    await t.platform.state.update('acadus.overleaf.lastSyncedCommit', undefined);
    await t.remote.commit({ 'main.tex': 'remote edit' });
    const result = await t.sync.pull();
    // Without the recovery the file would differ from an empty base on both sides: a conflict.
    expect(result.conflicts).toEqual([]);
    expect(result.changedFiles).toEqual(['main.tex']);
    expect(await t.read('main.tex')).toBe('remote edit');
    expect(
      t.platform.log.entries.some((e) =>
        /shadow clone's HEAD [0-9a-f]{7,} as the base/.test(e.message),
      ),
    ).toBe(true);
    expect(t.platform.state.get('acadus.overleaf.lastSyncedCommit')).not.toBe('');
  });

  it('keeps a local-only edit as a local change under the recovered base', async () => {
    const t = await setup();
    await t.sync.pull();
    await t.platform.state.update('acadus.overleaf.lastSyncedCommit', undefined);
    await t.write('main.tex', 'local edit');
    const result = await t.sync.pull();
    expect(result.conflicts).toEqual([]);
    expect(await t.read('main.tex')).toBe('local edit');
    await t.sync.push();
    expect(await t.remote.read('main.tex')).toBe('local edit');
  });

  it('still detects a two-sided edit with the recovered base', async () => {
    const t = await setup();
    await t.sync.pull();
    await t.platform.state.update('acadus.overleaf.lastSyncedCommit', undefined);
    await t.remote.commit({ 'main.tex': 'remote edit' });
    await t.write('main.tex', 'local edit');
    expect((await t.sync.pull()).conflicts.map((c) => c.path)).toEqual(['main.tex']);
  });

  it('has no base on a fresh clone without a shadow folder: a differing file conflicts', async () => {
    const t = await setup();
    await t.write('main.tex', 'different');
    const result = await t.sync.pull();
    expect(result.conflicts.map((c) => c.path)).toEqual(['main.tex']);
    expect(t.platform.log.entries.some((e) => e.message.includes('as the base'))).toBe(false);
  });

  it('prefers a stored commit over the shadow HEAD', async () => {
    const t = await setup();
    await t.sync.pull();
    const stored = t.platform.state.get('acadus.overleaf.lastSyncedCommit');
    await t.remote.commit({ 'main.tex': 'remote edit' });
    await t.sync.pull();
    expect(t.platform.state.get('acadus.overleaf.lastSyncedCommit')).not.toBe(stored);
    expect(t.platform.log.entries.some((e) => e.message.includes('as the base'))).toBe(false);
  });

  it('ignores a stored commit the shadow clone does not have: no base', async () => {
    const t = await setup();
    await t.sync.pull();
    await t.platform.state.update('acadus.overleaf.lastSyncedCommit', '0'.repeat(40));
    await t.write('main.tex', 'local edit');
    const result = await t.sync.pull();
    expect(result.conflicts.map((c) => c.path)).toEqual(['main.tex']);
  });
});

describe('credentials and the token', () => {
  it('testOverleafCredentialsRoundTripThroughTheSecretStore', async () => {
    const t = await setup();
    const credentials = t.workspace.get(OverleafCredentialsKey);
    const url = 'https://git.overleaf.com/some-project-id';
    await credentials.storeToken(url, 'secret-token-123');
    expect(await credentials.resolveToken(url)).toBe('secret-token-123');
    expect(t.platform.secrets.keys()).toContain(`acadus.overleaf.token:${url}`);
    await credentials.storeToken(url, null);
    expect(await credentials.resolveToken(url)).toBeUndefined();
    expect(t.platform.secrets.keys()).not.toContain(`acadus.overleaf.token:${url}`);
  });

  it('treats blank tokens as absent and deletes the entry', async () => {
    const t = await setup();
    const credentials = t.workspace.get(OverleafCredentialsKey);
    await credentials.storeToken('https://x/y', 'abc');
    await credentials.storeToken('https://x/y', '   ');
    expect(await credentials.resolveToken('https://x/y')).toBeUndefined();
    await credentials.storeDefaultToken('tok');
    expect(await credentials.resolveDefaultToken()).toBe('tok');
    expect(t.platform.secrets.keys()).toContain('acadus.overleaf.token:default');
    await credentials.storeDefaultToken('');
    expect(await credentials.resolveDefaultToken()).toBeUndefined();
  });

  it('testFailedFetchNeverExposesTokenInErrorOrGitArguments', async () => {
    // Nothing listens on port 1, so the fetch fails fast with git's own "unable to access" error,
    // the path a wrong token or an Overleaf outage takes.
    const url = 'https://127.0.0.1:1/acadus-test-project';
    const secret = 'olp_secret_token_123';
    const seen: ProcessSpec[] = [];
    const t = await setup({
      process: (real) => ({
        run: (spec) => {
          seen.push(spec);
          return real.run(spec);
        },
        spawn: (spec) => real.spawn(spec),
        findExecutable: (name, options) => real.findExecutable(name, options),
      }),
    });
    await t.platform.settings.update('acadus.overleaf.remoteUrl', url, 'workspace');
    await t.workspace.get(OverleafCredentialsKey).storeToken(url, secret);
    const result = await t.sync.pull();
    expect(result.success).toBe(false);
    expect(result.error).toBeTruthy();
    expect(result.error).not.toContain(secret);
    expect(seen.flatMap((s) => s.argv).some((a) => a.includes(secret))).toBe(false);
    const fetch = seen.find((s) => s.argv.includes('fetch'))!;
    expect(fetch.env?.[OVERLEAF_TOKEN_ENV]).toBe(secret);
    expect(fetch.argv.slice(0, 5)).toEqual(['git', ...credentialHelperArgs()]);
    expect(t.platform.log.entries.map((e) => e.message).join('\n')).not.toContain(secret);
  });

  it('a token is only used for an https remote', async () => {
    const seen: ProcessSpec[] = [];
    const t = await setup({
      process: (real) => ({
        run: (spec) => {
          seen.push(spec);
          return real.run(spec);
        },
        spawn: (spec) => real.spawn(spec),
        findExecutable: (name, options) => real.findExecutable(name, options),
      }),
    });
    await t.workspace.get(OverleafCredentialsKey).storeToken(t.remote.url, 'tok');
    await t.sync.pull();
    expect(seen.every((s) => s.env?.[OVERLEAF_TOKEN_ENV] === undefined)).toBe(true);
    expect(seen.every((s) => !s.argv.includes('credential.helper='))).toBe(true);
  });

  it('removes a token that git echoes back from an error message', async () => {
    const secret = 'olp_leaky_token';
    const t = await setup({
      process: (real) => ({
        run: async (spec) => {
          const result = await real.run(spec);
          if (spec.argv.includes('fetch')) {
            return { ...result, exitCode: 128, stderr: `fatal: bad credentials ${secret}` };
          }
          return result;
        },
        spawn: (spec) => real.spawn(spec),
        findExecutable: (name, options) => real.findExecutable(name, options),
      }),
    });
    const url = 'https://127.0.0.1:1/p';
    await t.platform.settings.update('acadus.overleaf.remoteUrl', url, 'workspace');
    await t.workspace.get(OverleafCredentialsKey).storeToken(url, secret);
    const result = await t.sync.pull();
    expect(result.error).toContain('fatal: bad credentials ***');
    expect(result.error).not.toContain(secret);
  });

  it('testCredentialHelperHandsTokenToGitThroughTheEnvironment', async () => {
    const output = await new Promise<string>((resolve, reject) => {
      const child = execFile(
        'git',
        [...credentialHelperArgs(), 'credential', 'fill'],
        { env: { ...GIT_TEST_ENV, [OVERLEAF_TOKEN_ENV]: 'olp_secret_token_123' } },
        (error, stdout, stderr) =>
          error ? reject(new Error(`${error.message}\n${stderr}`)) : resolve(stdout),
      );
      child.stdin?.end('protocol=https\nhost=git.overleaf.com\npath=abc123\n\n');
    });
    const lines = output.split('\n');
    expect(lines).toContain('username=git');
    expect(lines).toContain('password=olp_secret_token_123');
  });

  it('keeps the credential helper byte-identical to the Kotlin text', () => {
    expect(credentialHelperArgs()).toEqual([
      '-c',
      'credential.helper=',
      '-c',
      'credential.helper=!f() { test "$1" = get && printf \'username=git\\npassword=%s\\n\' "$ACADUS_OVERLEAF_TOKEN"; }; f',
    ]);
  });
});

describe('connect', () => {
  it('normalizes the URL into the workspace setting, stores the token and ignores the shadow folder', async () => {
    const t = await setup({ connected: false });
    const connection = await t.sync.connect('https://git:olp_embedded@git.overleaf.com/abc123.git');
    expect(connection).toEqual({
      remoteUrl: 'https://git.overleaf.com/abc123',
      tokenStored: true,
      syncRoot: 'paper',
    });
    expect(t.platform.settings.get('acadus.overleaf.remoteUrl')).toBe(
      'https://git.overleaf.com/abc123',
    );
    expect(
      await t.workspace.get(OverleafCredentialsKey).resolveToken('https://git.overleaf.com/abc123'),
    ).toBe('olp_embedded');
    expect(t.platform.settings.updates.map((u) => String(u.value)).join('\n')).not.toContain(
      'olp_embedded',
    );
    expect(await readFile(path.join(t.project.dir, '.gitignore'), 'utf8')).toContain(
      '.acadus/overleaf-shadow/',
    );
  });

  it('takes the token from the explicit argument, then the URL, then the stored one, then the default', async () => {
    const t = await setup({ connected: false });
    const credentials = t.workspace.get(OverleafCredentialsKey);
    const url = 'https://git.overleaf.com/p1';
    await credentials.storeDefaultToken('default-token');
    await t.sync.connect('p1');
    expect(await credentials.resolveToken(url)).toBe('default-token');
    await credentials.storeToken(url, 'stored-token');
    await t.sync.connect('p1');
    expect(await credentials.resolveToken(url)).toBe('stored-token');
    await t.sync.connect('https://git:in-url@git.overleaf.com/p1');
    expect(await credentials.resolveToken(url)).toBe('in-url');
    await t.sync.connect('https://git:in-url@git.overleaf.com/p1', 'explicit');
    expect(await credentials.resolveToken(url)).toBe('explicit');
  });

  it('connects twice without duplicating the gitignore entry and reports no token when there is none', async () => {
    const t = await setup({ connected: false });
    const first = await t.sync.connect('abc');
    expect(first.tokenStored).toBe(false);
    await t.sync.connect('abc');
    const text = await readFile(path.join(t.project.dir, '.gitignore'), 'utf8');
    expect(text.match(/overleaf-shadow/g)).toHaveLength(1);
  });

  it('refuses a blank input with the message agents see', async () => {
    const t = await setup({ connected: false });
    await expect(t.sync.connect('  ')).rejects.toThrow(
      "Pass the Overleaf project's git URL or id (Overleaf menu > Git).",
    );
  });

  it('reports a widened sync root relative to the project', async () => {
    const t = await setup({ connected: false, registrations: [graphWith(['figures/f.pdf'])] });
    await mkdir(path.join(t.project.dir, 'figures'), { recursive: true });
    await writeFile(path.join(t.project.dir, 'figures/f.pdf'), 'f');
    expect((await t.sync.connect('abc')).syncRoot).toBe('');
  });
});

describe('shadow clone', () => {
  it('is a plain git repository under .acadus/overleaf-shadow at the remote tip after a pull', async () => {
    const t = await setup();
    await t.sync.pull();
    const shadow = path.join(t.project.dir, '.acadus/overleaf-shadow');
    expect((await stat(path.join(shadow, '.git'))).isDirectory()).toBe(true);
    expect((await git(shadow, 'rev-parse', 'HEAD')).trim()).toBe(await t.remote.head());
    expect((await git(shadow, 'rev-parse', '--abbrev-ref', 'HEAD')).trim()).toBe('main');
  });

  it('is left at the pushed commit after a push', async () => {
    const t = await setup();
    await t.sync.pull();
    await t.write('main.tex', 'edit');
    await t.sync.push();
    const shadow = path.join(t.project.dir, '.acadus/overleaf-shadow');
    expect((await git(shadow, 'rev-parse', 'HEAD')).trim()).toBe(await t.remote.head());
    expect(t.platform.state.get('acadus.overleaf.lastSyncedCommit')).toBe(await t.remote.head());
  });
});

describe('binary conflicts (OVL-10)', () => {
  // Not valid UTF-8 and holds NUL bytes, so a text round trip would change it.
  const localBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0xff, 0xfe, 0xc3, 0x28, 0, 1]);
  const remoteBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0xfe, 0xff, 0xc3, 0x28, 0, 2]);

  async function binaryConflict(name = 'figs/plot.png') {
    const t = await setup();
    await t.remote.commit({ [name]: Buffer.from([0, 1, 2, 3]) });
    await t.sync.pull();
    await t.remote.commit({ [name]: remoteBytes });
    await t.write(name, localBytes);
    return { t, name };
  }

  it('reports a binary conflict without decoding either side, and keeps the local bytes', async () => {
    const { t, name } = await binaryConflict();
    const result = await t.sync.pull();
    expect(result.success).toBe(true);
    expect(result.conflicts).toHaveLength(1);
    const conflict = result.conflicts[0]!;
    expect(conflict.path).toBe(name);
    expect(conflict.binary).toBe(true);
    expect(conflict.localContent).toBeNull();
    expect(conflict.remoteContent).toBeNull();
    expect((await readFile(t.paper(name))).equals(localBytes)).toBe(true);
  });

  it('saves the Overleaf bytes next to the local file as <name>.overleaf.<ext>', async () => {
    const { t, name } = await binaryConflict();
    const result = await t.sync.pull();
    expect(result.conflicts[0]!.remoteCopy).toBe('figs/plot.overleaf.png');
    expect((await readFile(t.paper('figs/plot.overleaf.png'))).equals(remoteBytes)).toBe(true);
    expect((await readFile(t.paper(name))).equals(localBytes)).toBe(true);
  });

  it('detects binary content by its bytes when the extension is unknown', async () => {
    const t = await setup();
    await t.remote.commit({ 'data.xyz': 'a' });
    await t.sync.pull();
    await t.remote.commit({ 'data.xyz': Buffer.from([0xc3, 0x28, 0xa0, 0xa1]) });
    await t.write('data.xyz', 'b');
    const result = await t.sync.pull();
    expect(result.conflicts.map((c) => [c.path, c.binary])).toEqual([['data.xyz', true]]);
  });

  it('does not push anything while a binary conflict is open', async () => {
    const { t, name } = await binaryConflict();
    await t.sync.pull();
    const pushed = await t.sync.push();
    expect(pushed.success).toBe(true);
    expect(pushed.conflicts.map((c) => c.path)).toEqual([name]);
    expect((await t.remote.readBytes(name))!.equals(remoteBytes)).toBe(true);
    expect(await t.remote.files()).not.toContain('figs/plot.overleaf.png');
  });

  it('keep local: the local bytes stay and the next push sends exactly them', async () => {
    const { t, name } = await binaryConflict();
    const pulled = await t.sync.pull();
    t.platform.prompts.willPick('local');
    expect(await t.sync.reviewConflicts(pulled.conflicts)).toEqual([]);
    expect((await readFile(t.paper(name))).equals(localBytes)).toBe(true);
    await expect(stat(t.paper('figs/plot.overleaf.png'))).rejects.toThrow();
    const pushed = await t.sync.push();
    expect(pushed.success).toBe(true);
    expect(pushed.conflicts).toEqual([]);
    expect((await t.remote.readBytes(name))!.equals(localBytes)).toBe(true);
    expect(await t.remote.files()).not.toContain('figs/plot.overleaf.png');
  });

  it('take Overleaf: the local file gets the Overleaf bytes exactly and a push changes nothing', async () => {
    const { t, name } = await binaryConflict();
    const pulled = await t.sync.pull();
    t.platform.prompts.willPick('remote');
    expect(await t.sync.reviewConflicts(pulled.conflicts)).toEqual([]);
    expect((await readFile(t.paper(name))).equals(remoteBytes)).toBe(true);
    await expect(stat(t.paper('figs/plot.overleaf.png'))).rejects.toThrow();
    const before = await t.remote.head();
    const pushed = await t.sync.push();
    expect(pushed.success).toBe(true);
    expect(await t.remote.head()).toBe(before);
  });

  it('leaves both copies when the user does not decide, and the conflict stays open', async () => {
    const { t, name } = await binaryConflict();
    const pulled = await t.sync.pull();
    t.platform.prompts.willPick(undefined);
    expect(await t.sync.reviewConflicts(pulled.conflicts)).toBeUndefined();
    expect((await readFile(t.paper(name))).equals(localBytes)).toBe(true);
    expect((await readFile(t.paper('figs/plot.overleaf.png'))).equals(remoteBytes)).toBe(true);
    expect((await t.sync.push()).conflicts.map((c) => c.path)).toEqual([name]);
    expect((await t.remote.readBytes(name))!.equals(remoteBytes)).toBe(true);
  });

  it('applies a binary choice given to applyConflictResolutions and refuses a path outside the root', async () => {
    const { t, name } = await binaryConflict();
    await t.sync.pull();
    const rejected = await t.sync.applyConflictResolutions({
      [name]: { choose: 'remote' },
      '../escape.png': { choose: 'remote' },
    });
    expect(rejected).toEqual(['../escape.png']);
    expect((await readFile(t.paper(name))).equals(remoteBytes)).toBe(true);
  });

  it('a binary file edited only locally is a plain local change, not a conflict', async () => {
    const t = await setup();
    await t.remote.commit({ 'figs/plot.png': remoteBytes });
    await t.sync.pull();
    await t.write('figs/plot.png', localBytes);
    const pulled = await t.sync.pull();
    expect(pulled.conflicts).toEqual([]);
    const pushed = await t.sync.push();
    expect(pushed.success).toBe(true);
    expect(pushed.conflicts).toEqual([]);
    expect((await t.remote.readBytes('figs/plot.png'))!.equals(localBytes)).toBe(true);
  });

  it('a text conflict next to a binary one still goes to the text review', async () => {
    const { t, name } = await binaryConflict();
    await t.remote.commit({ 'main.tex': 'remote text' });
    await t.write('main.tex', 'local text');
    const pulled = await t.sync.pull();
    expect(pulled.conflicts.map((c) => [c.path, c.binary ?? false]).sort()).toEqual([
      ['figs/plot.png', true],
      ['main.tex', false],
    ]);
    t.platform.prompts.willPick('local');
    t.platform.prompts.willReview((request) => {
      expect(request.files.map((f) => f.path)).toEqual(['main.tex']);
      return {
        files: [{ path: 'main.tex', content: 'merged', hunks: [], accepted: true }],
      };
    });
    expect(await t.sync.reviewConflicts(pulled.conflicts)).toEqual([]);
    expect(await t.read('main.tex')).toBe('merged');
    expect((await readFile(t.paper(name))).equals(localBytes)).toBe(true);
  });
});

describe('files that exist on Overleaf are not deleted by a push (OVL-05)', () => {
  const widen = async (t: Awaited<ReturnType<typeof setup>>) => {
    await writeFile(path.join(t.project.dir, 'acadus-values.tex'), '\\newcommand{\\acc}{99}');
  };
  const wideSetup = () => setup({ registrations: [graphWith([])] });

  it('keeps an Overleaf-only root file that a pull wrote outside the manuscript folder', async () => {
    const t = await wideSetup();
    await widen(t);
    await t.remote.commit({ 'README.txt': 'about this project', 'refs/extra.bib': '@misc{a}' });
    expect(await t.sync.syncRootDir()).toBe(t.project.dir);
    const pulled = await t.sync.pull();
    expect(pulled.success).toBe(true);
    expect(await readFile(path.join(t.project.dir, 'README.txt'), 'utf8')).toBe(
      'about this project',
    );
    const pushed = await t.sync.push();
    expect(pushed.success).toBe(true);
    expect(await t.remote.read('README.txt')).toBe('about this project');
    expect(await t.remote.read('refs/extra.bib')).toBe('@misc{a}');
    expect(await t.remote.read('acadus-values.tex')).toBe('\\newcommand{\\acc}{99}');
    // And again, so a second sync cannot remove it either.
    await t.sync.pull();
    await t.sync.push();
    expect(await t.remote.read('README.txt')).toBe('about this project');
  });

  it('still removes the file on Overleaf when the user deleted it locally after the sync', async () => {
    const t = await wideSetup();
    await widen(t);
    await t.remote.commit({ 'README.txt': 'about this project' });
    await t.sync.pull();
    await t.sync.push();
    await rm(path.join(t.project.dir, 'README.txt'));
    await t.sync.push();
    expect(await t.remote.read('README.txt')).toBeUndefined();
  });

  it('pushes a local edit of a pulled root file', async () => {
    const t = await wideSetup();
    await widen(t);
    await t.remote.commit({ 'README.txt': 'v1' });
    await t.sync.pull();
    await writeFile(path.join(t.project.dir, 'README.txt'), 'v2');
    await t.sync.push();
    expect(await t.remote.read('README.txt')).toBe('v2');
  });

  it('does not overwrite a different local file of the same name on the first wide pull', async () => {
    const t = await wideSetup();
    await widen(t);
    await writeFile(path.join(t.project.dir, 'README.txt'), 'the project readme');
    await t.remote.commit({ 'README.txt': 'overleaf readme' });
    const pulled = await t.sync.pull();
    expect(pulled.conflicts.map((c) => c.path)).toEqual(['README.txt']);
    expect(await readFile(path.join(t.project.dir, 'README.txt'), 'utf8')).toBe(
      'the project readme',
    );
  });

  it('deletes nothing on Overleaf when the sync root widens after files were synced', async () => {
    const t = await wideSetup();
    await t.remote.commit({ 'README.txt': 'about this project', 'sections/a.tex': 'a' });
    await t.sync.pull();
    await t.sync.push();
    // The values file appears outside the manuscript folder: the sync root becomes the project root.
    await widen(t);
    expect(await t.sync.syncRootDir()).toBe(t.project.dir);
    await t.sync.pull();
    const pushed = await t.sync.push();
    expect(pushed.success).toBe(true);
    expect(await t.remote.read('README.txt')).toBe('about this project');
    expect(await t.remote.read('sections/a.tex')).toBe('a');
    expect(await t.remote.read('main.tex')).toBe('seed');
  });
});

describe('an interrupted sync does not wedge the shadow clone (OVL-04)', () => {
  /** Fails the first `git commit` of the shadow clone, as a push interrupted between staging and commit. */
  class InterruptingRunner implements ProcessRunner {
    interrupted = false;
    armed = true;
    constructor(private readonly real: ProcessRunner) {}
    async run(spec: ProcessSpec): Promise<ProcessResult> {
      if (this.armed && spec.argv.includes('commit')) {
        this.armed = false;
        this.interrupted = true;
        return {
          exitCode: 130,
          stdout: '',
          stderr: 'interrupted',
          timedOut: false,
          cancelled: false,
        } as ProcessResult;
      }
      return await this.real.run(spec);
    }
    spawn(spec: ProcessSpec): RunningProcess {
      return this.real.spawn(spec);
    }
    findExecutable(name: string, options?: Parameters<ProcessRunner['findExecutable']>[1]) {
      return this.real.findExecutable(name, options);
    }
  }

  const shadowOf = (t: { project: { dir: string } }) =>
    path.join(t.project.dir, '.acadus/overleaf-shadow');

  async function interruptedPush() {
    let runner: InterruptingRunner | undefined;
    const t = await setup({
      process: (real) => {
        runner = new InterruptingRunner(real);
        return runner;
      },
    });
    await t.sync.pull();
    await t.write('main.tex', 'local edit');
    await t.write('notes.tex', 'new local file');
    const failed = await t.sync.push();
    expect(failed.success).toBe(false);
    expect(runner!.interrupted).toBe(true);
    // The staged copy of the local files is still in the shadow clone.
    expect((await git(shadowOf(t), 'status', '--porcelain')).trim()).not.toBe('');
    return t;
  }

  it('the next push recovers the shadow clone and sends the local edits', async () => {
    const t = await interruptedPush();
    const result = await t.sync.push();
    expect(result.success).toBe(true);
    expect(result.conflicts).toEqual([]);
    expect(await t.remote.read('main.tex')).toBe('local edit');
    expect(await t.remote.read('notes.tex')).toBe('new local file');
    expect((await git(shadowOf(t), 'status', '--porcelain')).trim()).toBe('');
  });

  it('a pull recovers the shadow clone when the remote changed the same file', async () => {
    const t = await interruptedPush();
    await t.remote.commit({ 'main.tex': 'remote edit' });
    const result = await t.sync.pull();
    expect(result.success).toBe(true);
    expect(result.conflicts.map((c) => c.path)).toEqual(['main.tex']);
    // The real files are untouched.
    expect(await t.read('main.tex')).toBe('local edit');
    expect(await t.read('notes.tex')).toBe('new local file');
  });

  it('a pull after an interrupted push still imports remote-only changes', async () => {
    const t = await interruptedPush();
    await t.remote.commit({ 'other.tex': 'from overleaf' });
    const result = await t.sync.pull();
    expect(result.success).toBe(true);
    expect(await t.read('other.tex')).toBe('from overleaf');
    expect(await t.read('main.tex')).toBe('local edit');
  });

  it('removes a stale index.lock left by a killed git', async () => {
    const t = await setup();
    await t.sync.pull();
    await writeFile(path.join(shadowOf(t), '.git', 'index.lock'), '');
    await t.write('main.tex', 'local edit');
    const result = await t.sync.push();
    expect(result.success).toBe(true);
    expect(await t.remote.read('main.tex')).toBe('local edit');
  });

  it('abandons a merge that was left open in the shadow clone', async () => {
    const t = await setup();
    await t.sync.pull();
    const shadow = shadowOf(t);
    const head = (await git(shadow, 'rev-parse', 'HEAD')).trim();
    await writeFile(path.join(shadow, '.git', 'MERGE_HEAD'), `${head}\n`);
    await writeFile(path.join(shadow, 'main.tex'), '<<<<<<< conflict marker');
    await t.remote.commit({ 'other.tex': 'x' });
    const result = await t.sync.pull();
    expect(result.success).toBe(true);
    expect(await t.read('other.tex')).toBe('x');
    expect(await t.read('main.tex')).toBe('seed');
    await expect(stat(path.join(shadow, '.git', 'MERGE_HEAD'))).rejects.toThrow();
  });

  it('recovers a shadow clone with staged files and no commit yet', async () => {
    const t = await setup();
    const shadow = shadowOf(t);
    await mkdir(shadow, { recursive: true });
    await git(shadow, 'init');
    await writeFile(path.join(shadow, 'stray.tex'), 'half written');
    await git(shadow, 'add', '-A');
    const result = await t.sync.pull();
    expect(result.success).toBe(true);
    expect(await t.read('main.tex')).toBe('seed');
    await expect(stat(t.paper('stray.tex'))).rejects.toThrow();
  });
});
