import { mkdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  CancellationTokenSource,
  McpSessionKey,
  OverleafCredentialsKey,
  TOOL_SPECS,
  ToolError,
  Toolbox,
  createWorkspaceResolver,
  operation,
  overleafPushBlockedMessage,
  registerOpsServices,
  registerOverleafServices,
} from '../../src';
import { OverleafOps } from '../../src/ops/OverleafOps';
import { overleafTools } from '../../src/ops/tools/overleaf';
import { useTempProjects } from '../../src/testing/vitest';
import { FakeOverleafRemote, createRealWorkspace } from '../helpers/c7Workspace';
import { expectResultShape } from './resultShape';

vi.setConfig({ testTimeout: 30_000 });

const projects = useTempProjects();

async function setup(options: { hostile?: boolean; connected?: boolean } = {}) {
  const project = await projects.create(undefined, { hostileName: options.hostile });
  const remoteDir = await projects.create(undefined, { prefix: 'acadus-remote-' });
  const scratch = await projects.create(undefined, { prefix: 'acadus-scratch-' });
  const remote = await FakeOverleafRemote.create(remoteDir.dir, scratch.dir);
  const { workspace, platform } = createRealWorkspace(project.dir, {
    registrations: [registerOpsServices, registerOverleafServices],
  });
  await platform.settings.update('acadus.manuscript.root', 'paper/', 'workspace');
  if (options.connected !== false) {
    await platform.settings.update('acadus.overleaf.remoteUrl', remote.url, 'workspace');
  }
  const session = workspace.get(McpSessionKey);
  const ops = new OverleafOps(workspace, session);
  const paper = (rel: string) => path.join(project.dir, 'paper', rel);
  const write = async (rel: string, content: string) => {
    await mkdir(path.dirname(paper(rel)), { recursive: true });
    await writeFile(paper(rel), content);
  };
  const read = (rel: string) => readFile(paper(rel), 'utf8');
  const exists = async (file: string) => (await stat(file).catch(() => undefined)) !== undefined;
  return {
    project,
    remote,
    workspace,
    platform,
    session,
    ops,
    paper,
    write,
    read,
    exists,
    scratch,
  };
}

async function toolFailure(run: () => unknown): Promise<ToolError> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(ToolError);
    return error as ToolError;
  }
  throw new Error('expected a tool error');
}

describe('AcadusMcpOpsTest (Overleaf)', () => {
  it('testOverleafResolutionsWriteTheChosenSide', async () => {
    const t = await setup();
    await t.write('main.tex', 'local main');
    await t.write('old.tex', 'local old');
    t.session.setOverleafConflicts([
      { path: 'main.tex', localContent: 'local main', remoteContent: 'overleaf main' },
      { path: 'old.tex', localContent: 'local old', remoteContent: null },
      { path: 'intro.tex', localContent: null, remoteContent: 'overleaf intro' },
      { path: 'abstract.tex', localContent: 'local abstract', remoteContent: 'overleaf abstract' },
    ]);

    const report = await t.ops.resolve([
      { path: 'main.tex', action: 'take_overleaf' },
      { path: 'old.tex', action: 'take_overleaf' },
      { path: 'intro.tex', action: 'custom', content: 'merged intro' },
    ]);

    expect(await t.read('main.tex')).toBe('overleaf main');
    expect(await t.exists(t.paper('old.tex'))).toBe(false);
    expect(await t.read('intro.tex')).toBe('merged intro');
    expect(report.remainingConflicts).toEqual(['abstract.tex']);
    expect(report.applied).toEqual(['main.tex', 'old.tex', 'intro.tex']);
    expect(report.note).toBe(
      'Resolved files are written locally; acadus_overleaf_push sends them to Overleaf.',
    );
    expectResultShape('acadus_overleaf_resolve_conflicts', report);
  });

  it('testOverleafResolutionRefusesUnknownPathsAndEscapes', async () => {
    const t = await setup();
    await mkdir(t.paper('.'), { recursive: true });
    t.session.setOverleafConflicts([
      { path: '../escape.tex', localContent: 'a', remoteContent: 'b' },
    ]);
    expect(
      (await toolFailure(() => t.ops.resolve([{ path: 'other.tex', action: 'delete' }]))).message,
    ).toContain('No outstanding Overleaf conflict');
    expect(
      (await toolFailure(() => t.ops.resolve([{ path: '../escape.tex', action: 'take_overleaf' }])))
        .message,
    ).toContain('outside the sync root');
    expect(await t.exists(path.join(t.project.dir, 'escape.tex'))).toBe(false);
    t.session.setOverleafConflicts([{ path: 'main.tex', localContent: 'a', remoteContent: 'b' }]);
    expect(
      (await toolFailure(() => t.ops.resolve([{ path: 'main.tex', action: 'custom' }]))).message,
    ).toContain('needs content');
  });

  it('refuses a path that reaches out through a symbolic link, and a deep ../ chain', async () => {
    const t = await setup();
    const outside = await projects.create(undefined, { prefix: 'acadus-outside-' });
    await mkdir(t.paper('.'), { recursive: true });
    await symlink(outside.dir, t.paper('link'), 'dir');
    t.session.setOverleafConflicts([
      { path: 'link/stolen.tex', localContent: null, remoteContent: 'x' },
      { path: 'a/../../deep.tex', localContent: null, remoteContent: 'x' },
    ]);
    const error = await toolFailure(() =>
      t.ops.resolve([
        { path: 'link/stolen.tex', action: 'take_overleaf' },
        { path: 'a/../../deep.tex', action: 'take_overleaf' },
      ]),
    );
    expect(error.message).toBe(
      'Refused paths outside the sync root: link/stolen.tex, a/../../deep.tex',
    );
    expect(await t.exists(path.join(outside.dir, 'stolen.tex'))).toBe(false);
    expect(await t.exists(path.join(t.project.dir, 'deep.tex'))).toBe(false);
  });

  it('treats an absolute-looking conflict path as relative to the sync root', async () => {
    const t = await setup();
    await mkdir(t.paper('.'), { recursive: true });
    t.session.setOverleafConflicts([
      { path: '/abs.tex', localContent: null, remoteContent: 'inside' },
    ]);
    await t.ops.resolve([{ path: '/abs.tex', action: 'take_overleaf' }]);
    expect(await t.read('abs.tex')).toBe('inside');
  });

  it('a Windows-style path is one file name on this platform and never leaves the sync root', async () => {
    const t = await setup();
    await mkdir(t.paper('.'), { recursive: true });
    t.session.setOverleafConflicts([
      { path: '..\\win.tex', localContent: null, remoteContent: 'x' },
    ]);
    await t.ops.resolve([{ path: '..\\win.tex', action: 'take_overleaf' }]);
    expect(await t.exists(path.join(t.project.dir, 'win.tex'))).toBe(false);
  });

  it('unknown action names the four actions, and nothing is written when one resolution is bad', async () => {
    const t = await setup();
    await t.write('a.tex', 'local a');
    t.session.setOverleafConflicts([
      { path: 'a.tex', localContent: 'local a', remoteContent: 'remote a' },
      { path: 'b.tex', localContent: 'local b', remoteContent: 'remote b' },
    ]);
    const error = await toolFailure(() =>
      t.ops.resolve([
        { path: 'a.tex', action: 'take_overleaf' },
        { path: 'b.tex', action: 'merge' },
      ]),
    );
    expect(error.message).toBe(
      "Unknown action 'merge'. Use keep_local, take_overleaf, delete or custom.",
    );
    expect(await t.read('a.tex')).toBe('local a');
    expect([...t.session.overleafConflicts().keys()]).toEqual(['a.tex', 'b.tex']);
  });

  it('keep_local writes the local side back, and actions are case-insensitive', async () => {
    const t = await setup();
    await t.write('a.tex', 'edited since');
    t.session.setOverleafConflicts([
      { path: 'a.tex', localContent: 'local a', remoteContent: 'remote a' },
    ]);
    await t.ops.resolve([{ path: 'a.tex', action: 'KEEP_LOCAL' }]);
    expect(await t.read('a.tex')).toBe('local a');
  });

  it('a custom resolution keeps CRLF, non-ASCII text and trailing newlines byte for byte', async () => {
    const t = await setup({ hostile: true });
    const merged = '\\section{Überblick}\r\nzweite Zeile 😀\r\n\r\n';
    t.session.setOverleafConflicts([
      { path: 'sections/ü.tex', localContent: 'a', remoteContent: 'b' },
    ]);
    await mkdir(t.paper('sections'), { recursive: true });
    await t.ops.resolve([{ path: 'sections/ü.tex', action: 'custom', content: merged }]);
    expect(await t.read('sections/ü.tex')).toBe(merged);
  });

  it('an empty custom content is a valid resolution and writes an empty file', async () => {
    const t = await setup();
    await mkdir(t.paper('.'), { recursive: true });
    t.session.setOverleafConflicts([{ path: 'a.tex', localContent: 'a', remoteContent: 'b' }]);
    await t.ops.resolve([{ path: 'a.tex', action: 'custom', content: '' }]);
    expect(await t.read('a.tex')).toBe('');
  });

  it('binary conflicts are reported without content and resolved by keep_local or take_overleaf (OVL-10)', async () => {
    const t = await setup();
    const remoteBytes = Buffer.from([0x89, 0x50, 0, 0xff, 2]);
    const localBytes = Buffer.from([0x89, 0x50, 0, 0xfe, 1]);
    await t.remote.commit({ 'a.png': Buffer.from([0, 1]), 'b.png': Buffer.from([0, 2]) });
    await t.ops.pull();
    await t.remote.commit({ 'a.png': remoteBytes, 'b.png': remoteBytes });
    await writeFile(t.paper('a.png'), localBytes);
    await writeFile(t.paper('b.png'), localBytes);
    const pulled = await t.ops.pull();
    expectResultShape('acadus_overleaf_pull', pulled);
    expect(pulled.conflicts).toEqual([
      {
        path: 'a.png',
        existsLocally: true,
        existsOnOverleaf: true,
        binary: true,
        overleafCopy: 'a.overleaf.png',
      },
      {
        path: 'b.png',
        existsLocally: true,
        existsOnOverleaf: true,
        binary: true,
        overleafCopy: 'b.overleaf.png',
      },
    ]);
    const shown = t.ops.showConflict('a.png');
    expectResultShape('acadus_overleaf_show_conflict', shown);
    expect(shown).toEqual({
      path: 'a.png',
      localContent: null,
      overleafContent: null,
      binary: true,
      localSize: 5,
      overleafSize: 5,
      overleafCopy: 'a.overleaf.png',
    });
    expect(
      (await toolFailure(() => t.ops.resolve([{ path: 'a.png', action: 'custom', content: 'x' }])))
        .message,
    ).toContain('binary file');
    const report = await t.ops.resolve([
      { path: 'a.png', action: 'keep_local' },
      { path: 'b.png', action: 'take_overleaf' },
    ]);
    expect(report.remainingConflicts).toEqual([]);
    expect((await readFile(t.paper('a.png'))).equals(localBytes)).toBe(true);
    expect((await readFile(t.paper('b.png'))).equals(remoteBytes)).toBe(true);
    expect(await t.exists(t.paper('a.overleaf.png'))).toBe(false);
    expect(await t.exists(t.paper('b.overleaf.png'))).toBe(false);
    expect((await t.ops.push()).conflicts).toEqual([]);
    expect((await t.remote.readBytes('a.png'))!.equals(localBytes)).toBe(true);
    expect((await t.remote.readBytes('b.png'))!.equals(remoteBytes)).toBe(true);
  });

  it('show_conflict returns both sides with null for a missing one, and refuses an unknown path', async () => {
    const t = await setup();
    t.session.setOverleafConflicts([
      { path: 'a.tex', localContent: null, remoteContent: 'remote a' },
    ]);
    const shown = t.ops.showConflict('a.tex');
    expect(shown).toEqual({ path: 'a.tex', localContent: null, overleafContent: 'remote a' });
    expectResultShape('acadus_overleaf_show_conflict', shown);
    expect(() => t.ops.showConflict('zzz.tex')).toThrow(
      "No outstanding Overleaf conflict for 'zzz.tex'. Conflicts come from the latest acadus_overleaf_pull or acadus_overleaf_push.",
    );
  });
});

describe('Overleaf connect', () => {
  it('accepts a bare project id and stores the normalized URL and the token', async () => {
    const t = await setup({ connected: false });
    const connection = await t.ops.connect('66f0abc123', 'tok-1');
    expect(connection).toEqual({
      remoteUrl: 'https://git.overleaf.com/66f0abc123',
      tokenStored: true,
      syncRoot: 'paper',
    });
    expectResultShape('acadus_overleaf_connect', connection);
    expect(t.platform.settings.get('acadus.overleaf.remoteUrl')).toBe(
      'https://git.overleaf.com/66f0abc123',
    );
    expect(
      await t.workspace
        .get(OverleafCredentialsKey)
        .resolveToken('https://git.overleaf.com/66f0abc123'),
    ).toBe('tok-1');
    expect(await readFile(path.join(t.project.dir, '.gitignore'), 'utf8')).toContain(
      '.acadus/overleaf-shadow/',
    );
  });

  it('accepts the git URL and a URL with the token embedded, and keeps the token out of the setting', async () => {
    const t = await setup({ connected: false });
    const c = await t.ops.connect('https://git@git.overleaf.com/abc/', null);
    expect(c.remoteUrl).toBe('https://git.overleaf.com/abc');
    expect(c.tokenStored).toBe(false);
    const embedded = await t.ops.connect('https://git:olp_secret@git.overleaf.com/abc.git', null);
    expect(embedded).toMatchObject({
      remoteUrl: 'https://git.overleaf.com/abc',
      tokenStored: true,
    });
    expect(t.platform.settings.get('acadus.overleaf.remoteUrl')).not.toContain('olp_secret');
    expect(
      await t.workspace.get(OverleafCredentialsKey).resolveToken('https://git.overleaf.com/abc'),
    ).toBe('olp_secret');
  });

  it('falls back from the explicit token to the stored one for that remote, then the account token', async () => {
    const t = await setup({ connected: false });
    const credentials = t.workspace.get(OverleafCredentialsKey);
    await credentials.storeDefaultToken('account-token');
    const first = await t.ops.connect('proj1', null);
    expect(first.tokenStored).toBe(true);
    expect(await credentials.resolveToken('https://git.overleaf.com/proj1')).toBe('account-token');
    await credentials.storeToken('https://git.overleaf.com/proj2', 'remote-token');
    await t.ops.connect('proj2', '   ');
    expect(await credentials.resolveToken('https://git.overleaf.com/proj2')).toBe('remote-token');
    await t.ops.connect('proj2', 'explicit');
    expect(await credentials.resolveToken('https://git.overleaf.com/proj2')).toBe('explicit');
  });

  it('refuses a blank URL with the text that says where to find it', async () => {
    const t = await setup({ connected: false });
    expect((await toolFailure(() => t.ops.connect('   ', null))).message).toBe(
      "Pass the Overleaf project's git URL or id (Overleaf menu > Git).",
    );
  });
});

describe('Overleaf pull and push through the ops', () => {
  it('pull reports the changed files and stores the conflicts in the session; show and resolve then push', async () => {
    const t = await setup();
    await t.ops.pull(); // establishes the base at "seed"
    await t.remote.commit({ 'main.tex': 'remote change' });
    await t.write('main.tex', 'local main');
    const pulled = await t.ops.pull();
    expectResultShape('acadus_overleaf_pull', pulled);
    expect(pulled).toMatchObject({
      success: true,
      error: null,
      conflicts: [{ path: 'main.tex', existsLocally: true, existsOnOverleaf: true }],
      syncRoot: 'paper',
    });
    expect(pulled.note).toContain('Conflicting files were left untouched locally');
    expect(await t.read('main.tex')).toBe('local main');
    expect(t.ops.showConflict('main.tex')).toEqual({
      path: 'main.tex',
      localContent: 'local main',
      overleafContent: 'remote change',
    });

    // a push with the conflict open sends nothing and carries the blocked message
    const blocked = await t.ops.push();
    expect(blocked.success).toBe(true);
    expect(blocked.note).toBe(overleafPushBlockedMessage([{ path: 'main.tex' }]));
    expect(await t.remote.read('main.tex')).toBe('remote change');
    expect([...t.session.overleafConflicts().keys()]).toEqual(['main.tex']);

    await t.ops.resolve([{ path: 'main.tex', action: 'take_overleaf' }]);
    expect(await t.read('main.tex')).toBe('remote change');
    await t.write('main.tex', 'merged');
    const pushed = await t.ops.push();
    expect(pushed).toMatchObject({ success: true, conflicts: [], note: 'Pushed to Overleaf.' });
    expect(await t.remote.read('main.tex')).toBe('merged');
    expect(t.session.overleafConflicts().size).toBe(0);
  });

  it('a successful pull replaces the outstanding conflicts', async () => {
    const t = await setup();
    t.session.setOverleafConflicts([{ path: 'old.tex', localContent: 'a', remoteContent: 'b' }]);
    const report = await t.ops.pull();
    expect(report.conflicts).toEqual([]);
    expect(t.session.overleafConflicts().size).toBe(0);
  });

  it('not connected is a failed report, not an exception, and conflicts are kept', async () => {
    const t = await setup({ connected: false });
    t.session.setOverleafConflicts([{ path: 'x.tex', localContent: 'a', remoteContent: 'b' }]);
    const report = await t.ops.pull();
    expect(report).toMatchObject({
      success: false,
      error: 'Overleaf is not connected',
      note: null,
    });
    expect(t.session.overleafConflicts().size).toBe(1);
    expectResultShape('acadus_overleaf_pull', report);
  });

  it('a cancelled operation ends as a failed report and leaves the conflicts alone', async () => {
    const t = await setup();
    t.session.setOverleafConflicts([{ path: 'x.tex', localContent: 'a', remoteContent: 'b' }]);
    const source = new CancellationTokenSource();
    source.cancel();
    const report = await t.ops.pull(operation({ token: source.token }));
    expect(report.success).toBe(false);
    expect(report.error).toBe('The Overleaf sync was cancelled.');
    expect(t.session.overleafConflicts().size).toBe(1);
    const pushed = await t.ops.push(operation({ token: source.token }));
    expect(pushed.success).toBe(false);
    expect(await t.remote.read('main.tex')).toBe('seed');
  });

  it('works in a project folder with spaces and non-ASCII characters', async () => {
    const t = await setup({ hostile: true });
    expect((await t.ops.pull()).changedFiles).toEqual(['main.tex']);
    await t.write('main.tex', 'edit');
    expect((await t.ops.push()).success).toBe(true);
    expect(await t.remote.read('main.tex')).toBe('edit');
  });
});

describe('Toolbox: Overleaf tools', () => {
  async function boxed() {
    const t = await setup();
    const toolbox = new Toolbox({
      specs: TOOL_SPECS,
      handlers: overleafTools,
      resolver: createWorkspaceResolver(
        () => [t.workspace],
        () => undefined,
      ),
      braveMode: () => false,
    });
    return { ...t, toolbox };
  }

  it('asks before pushing and sends nothing when the user denies', async () => {
    const t = await boxed();
    await t.write('main.tex', 'local edit');
    t.platform.prompts.willConfirm(false);
    const denied = await t.toolbox.call('acadus_overleaf_push', {});
    expect(denied).toEqual({ text: 'The user declined: push to Overleaf.', isError: true });
    expect(await t.remote.read('main.tex')).toBe('seed');
    expect(t.platform.prompts.calls[0]?.args).toMatchObject({
      title: 'Acadus: push to Overleaf',
      message: 'An AI agent wants to push the local manuscript to the connected Overleaf project.',
    });
  });

  it('pushes after Allow, under a progress display, and the report has the catalog shape', async () => {
    const t = await boxed();
    await t.toolbox.call('acadus_overleaf_pull', {});
    await t.write('main.tex', 'local edit');
    t.platform.prompts.willConfirm(true);
    const outcome = await t.toolbox.call('acadus_overleaf_push', {});
    expect(outcome.isError).toBe(false);
    expectResultShape('acadus_overleaf_push', JSON.parse(outcome.text));
    expect(await t.remote.read('main.tex')).toBe('local edit');
    expect(t.platform.prompts.progress.map((p) => p.options.title)).toEqual([
      'Acadus: pulling from Overleaf',
      'Acadus: pushing to Overleaf',
    ]);
  });

  it('does not ask for pull, show, resolve and connect', async () => {
    const t = await boxed();
    await t.toolbox.call('acadus_overleaf_pull', {});
    await t.remote.commit({ 'main.tex': 'remote change' });
    await t.write('main.tex', 'local main');
    const pull = await t.toolbox.call('acadus_overleaf_pull', {});
    expect((JSON.parse(pull.text) as { conflicts: unknown[] }).conflicts).toHaveLength(1);
    const shown = await t.toolbox.call('acadus_overleaf_show_conflict', { path: 'main.tex' });
    expect(JSON.parse(shown.text)).toMatchObject({
      localContent: 'local main',
      overleafContent: 'remote change',
    });
    const resolved = await t.toolbox.call('acadus_overleaf_resolve_conflicts', {
      resolutions: [{ path: 'main.tex', action: 'keep_local' }],
    });
    expect(
      (JSON.parse(resolved.text) as { remainingConflicts: unknown[] }).remainingConflicts,
    ).toEqual([]);
    const connected = await t.toolbox.call('acadus_overleaf_connect', {
      remoteUrl: 'abc123',
      token: 't',
    });
    expectResultShape('acadus_overleaf_connect', JSON.parse(connected.text));
    expect(t.platform.prompts.calls.filter((c) => c.method === 'confirm')).toEqual([]);
  });

  it('turns a missing conflict into an error result with the Kotlin text', async () => {
    const t = await boxed();
    const outcome = await t.toolbox.call('acadus_overleaf_show_conflict', { path: 'nope.tex' });
    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain("No outstanding Overleaf conflict for 'nope.tex'");
  });

  it('rejects a resolution without an action as invalid arguments', async () => {
    const t = await boxed();
    await expect(
      t.toolbox.call('acadus_overleaf_resolve_conflicts', { resolutions: [{ path: 'a.tex' }] }),
    ).rejects.toThrow(/action is required/);
  });
});
