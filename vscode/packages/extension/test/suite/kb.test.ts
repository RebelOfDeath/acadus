import * as assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import {
  type AcadusWorkspace,
  AgentEngineRegistryKey,
  GitWork,
  ImplementationServiceKey,
  KbServerAccountsKey,
  KbTabOpenerKey,
  KnowledgeBaseOps,
  PlanServiceKey,
  SecretKeys,
} from '@acadus/core';
import { FakeAcadusKb, FakeAgentEngine, FakeKbServer, FAKE_KB_TOKEN } from '@acadus/core/testing';
import { trajectoryEnvironment } from '../../src/kb/runtime';
import { openTrajectoryTarget } from '../../src/kb/trajectory/flows';
import { RecordingWindow, getExtension, sleep, waitFor } from './util';

const exec = promisify(execFile);

/** What the suite reads from the live runtime of the extension (see `KB_RUNTIME` in src/kb/runtime.ts). */
interface LiveTab {
  tabState: { phase: string; src?: string; generation?: number; title?: string; message?: string };
  currentRoute: string;
  isHosted: boolean;
  browserUrl(): string | undefined;
  reload(): Promise<void>;
}
interface LiveTrajectory {
  ideaId: string;
  trajectory: { events: { kind: string; targets: { type: string; label: string }[] }[] };
  openTarget(event: number, target?: number): Promise<boolean>;
  openFromMenu(event: number): Promise<boolean>;
}
interface LiveRuntime {
  tabs: {
    current(): LiveTab | undefined;
    controllerFor(workspace: AcadusWorkspace, hosted?: unknown): LiveTab | undefined;
    open(workspace: AcadusWorkspace, route?: string, hosted?: unknown): Promise<void>;
    openCount(): number;
  };
  trajectories: { controllerFor(ideaId: string): LiveTrajectory | undefined; openCount(): number };
  forms: { open: readonly { controller: { cancel(): void } }[] };
}

const IDEA = 'idea-trust-probe-l5hip2';
const planJson = JSON.stringify({
  title: 'Trust calibration probe',
  brief: 'Build a probe that compares calibration with and without uncertainty.',
  approach: '1. Add scripts/probe.py.\n2. Declare the producer.',
  acceptance_criteria: ['The probe writes out/m.json'],
  smoke: { producer: 'probe', params: { n: '5' } },
  out_of_scope: ['Changing the manuscript'],
});
const summaryJson = JSON.stringify({
  summary: 'Built the probe producer',
  deviations: [],
  assumptions_changed: ['Latency matters less than expected'],
  hard: ['The CSV has no header row'],
  revised_statement: '',
});
const manifestWithProbe = [
  'version: 1',
  'producers:',
  '  - id: existing',
  '    script: scripts/existing.py',
  '    artifacts:',
  '      - {id: e, kind: value, path: out/e.json, selector: "$.e"}',
  '  - id: probe',
  '    script: scripts/probe.py',
  '    artifacts:',
  '      - {id: m, kind: value, path: out/m.json, selector: "$.m"}',
  '    tests:',
  `      - idea: ${IDEA}`,
  '        version: 2',
  '',
].join('\n');

/**
 * Runs in a window opened on a git repository with a fake acadus-kb as the knowledge base tool, the fake agent
 * engine as the engine of every role, and a FakeKbServer for hosted knowledge bases (ACADUS_SUITE=kb). Questions
 * are answered by a script, since nobody can click a modal in a test window; the knowledge base tab, the
 * trajectory panel, the CodeLenses and the commands are the extension's own.
 */
describe('The knowledge base, the trajectory and the implementation flow', () => {
  let workspace: AcadusWorkspace;
  let folder: vscode.WorkspaceFolder;
  let window: RecordingWindow;
  let restore: { dispose(): void } | undefined;
  let fake: FakeAcadusKb;
  let server: FakeKbServer;
  let engine: FakeAgentEngine;
  let planId = '';
  let recordId = '';

  /** Like `waitFor`, for a condition that has to read something. */
  const until = async (condition: () => Promise<boolean>, timeoutMs: number): Promise<void> => {
    const started = Date.now();
    while (!(await condition())) {
      if (Date.now() - started > timeoutMs) throw new Error(`Timed out after ${timeoutMs} ms`);
      await sleep(50);
    }
  };
  const rel = (...parts: string[]) => path.join(folder.uri.fsPath, ...parts);
  const runtime = (): LiveRuntime => {
    const found = (getExtension().exports.shell as unknown as Record<symbol, LiveRuntime>)[
      Symbol.for('acadus.kb.runtime')
    ];
    assert.ok(found, 'the runtime of the knowledge base feature exists once a command used it');
    return found;
  };
  const texts = (): string[] => window.texts();
  const mentions = (needle: string): boolean => texts().some((text) => text.includes(needle));
  const labels = (): string[] =>
    vscode.window.tabGroups.all.flatMap((group) => group.tabs.map((tab) => tab.label));
  const lensTitles = async (file: string): Promise<string[]> => {
    // The editor only asks the providers about a document it has opened.
    await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    const lenses =
      (await vscode.commands.executeCommand<vscode.CodeLens[]>(
        'vscode.executeCodeLensProvider',
        vscode.Uri.file(file),
      )) ?? [];
    return lenses.map((lens) => lens.command?.title ?? '');
  };
  const calls = async (): Promise<string[]> => (await fake.calls()).map((call) => call.join(' '));
  const git = (...args: string[]) =>
    exec('git', ['-c', 'user.useConfigOnly=false', ...args], { cwd: folder.uri.fsPath });
  const planFile = () => rel('.acadus', 'plans', `${planId}.md`);
  const target = (id: string = planId) => ({ workspace: workspace.root, planId: id });
  const closeAll = () => vscode.commands.executeCommand('workbench.action.closeAllEditors');
  const answerModals = (title: string) => {
    window.answer = (request) =>
      request.modal ? request.buttons.find((button) => button.title === title)?.title : undefined;
  };

  before(async function () {
    this.timeout(60_000);
    const first = vscode.workspace.workspaceFolders?.[0];
    assert.ok(first, 'a workspace folder is open');
    folder = first;
    const extension = getExtension();
    await waitFor(() => extension.isActive, 30_000);
    await extension.exports.shell.workspaces.ready;
    const found = extension.exports.shell.workspaces
      .list()
      .find((candidate) => candidate.root === folder.uri.fsPath);
    assert.ok(found, 'the folder is a tracked Acadus workspace');
    workspace = found;
    const toolDir = process.env['ACADUS_FAKE_KB_DIR'];
    assert.ok(toolDir, 'the harness made a fake acadus-kb');
    fake = await FakeAcadusKb.create(toolDir, { version: '2.0.0' });
    server = await FakeKbServer.start();
    engine = new FakeAgentEngine();
    workspace.get(AgentEngineRegistryKey).register(engine);
    window = new RecordingWindow();
    restore = extension.exports.shell.platform.window.substitute(window);
  });

  after(async () => {
    restore?.dispose();
    await server.close();
    await closeAll();
  });

  describe('setting up and opening the knowledge base', () => {
    it('Set Up creates the knowledge base, connects agents and turns on the context keys', async function () {
      this.timeout(60_000);
      await vscode.commands.executeCommand('acadus.knowledgeBase.setUp');

      await access(rel('literature', 'acadus-kb.toml'));
      assert.ok(
        mentions(
          'Literature Knowledge Base: Created a knowledge base in literature/. Claude Code in this project now has the acadus-kb skill and MCP server.',
        ),
        texts().join('\n'),
      );
      // The derived folder is kept out of search and file watching; the person's own entries stay.
      const settings = JSON.parse(
        await readFile(rel('.vscode', 'settings.json'), 'utf8'),
      ) as Record<string, unknown>;
      assert.deepEqual(settings['search.exclude'], {
        '**/node_modules': true,
        '**/.acadus-kb': true,
      });
      assert.deepEqual(settings['files.watcherExclude'], { '**/.acadus-kb/**': true });
      assert.equal(typeof settings['acadus.knowledgeBase.executablePath'], 'string');
      const keys = getExtension().exports.shell.contextKeys;
      await waitFor(() => keys.get('acadus.kbPresent') === true, 10_000);
      assert.equal(keys.get('acadus.kbIsServer'), false);
      assert.equal(keys.get('acadus.kbHasHosted'), false);
      assert.equal(keys.get('acadus.kbHasUpstreams'), false);
    });

    it('Open shows the knowledge base in one tab, served through the proxy', async function () {
      this.timeout(60_000);
      await vscode.commands.executeCommand('acadus.knowledgeBase.open');
      await waitFor(() => labels().some((label) => label.startsWith('Knowledge Base')), 20_000);
      const tab = runtime().tabs.controllerFor(workspace);
      assert.ok(tab);
      await waitFor(() => tab.tabState.phase === 'ready', 30_000);
      const src = tab.tabState.src ?? '';
      assert.match(src, /^http:\/\/127\.0\.0\.1:\d+\/[\w-]+\/\?acadus-theme=(light|dark)#\/$/);
      // The web server answers through the proxy, and not without the proxy's own token.
      const url = new URL(src);
      assert.equal((await fetch(`${url.origin}${url.pathname}healthz`)).status, 200);
      assert.equal((await fetch(`${url.origin}/healthz`)).status, 403);
      assert.ok((await calls()).some((call) => call.includes('serve web')));
    });

    it('opening it again focuses the tab and moves it to the route', async function () {
      this.timeout(30_000);
      await vscode.commands.executeCommand('acadus.knowledgeBase.open');
      await runtime().tabs.open(workspace, 'paper/lovelace2024');
      await waitFor(
        () => runtime().tabs.controllerFor(workspace)?.currentRoute === 'paper/lovelace2024',
        10_000,
      );
      assert.equal(runtime().tabs.openCount(), 1);
      assert.equal(labels().filter((label) => label.startsWith('Knowledge Base')).length, 1);
    });

    it('Reload loads the page again from the same server', async function () {
      this.timeout(30_000);
      const tab = runtime().tabs.controllerFor(workspace);
      assert.ok(tab);
      const before = tab.tabState.generation ?? 0;
      await vscode.commands.executeCommand('acadus.knowledgeBase.reload');
      await waitFor(() => (tab.tabState.generation ?? 0) > before, 10_000);
      assert.equal(tab.tabState.phase, 'ready');
    });

    it('closing the tab stops the proxy and the web server', async function () {
      this.timeout(60_000);
      const tab = runtime().tabs.controllerFor(workspace);
      const src = new URL(tab?.tabState.src ?? 'http://127.0.0.1:1/');
      await closeAll();
      await waitFor(() => runtime().tabs.openCount() === 0, 10_000);
      await until(async () => {
        try {
          await fetch(`${src.origin}${src.pathname}healthz`);
          return false;
        } catch {
          return true;
        }
      }, 10_000).catch(() => undefined);
      const closed = await fetch(`${src.origin}${src.pathname}healthz`).then(
        () => false,
        () => true,
      );
      assert.ok(closed, 'the proxy no longer answers');
    });
  });

  describe('the commands that cost money ask first', () => {
    it('Sync shows the estimate and runs nothing when the person cancels', async function () {
      this.timeout(60_000);
      window.messages.length = 0;
      window.answer = () => undefined;
      await vscode.commands.executeCommand('acadus.knowledgeBase.sync');
      const modal = window.messages.find((request) => request.modal);
      assert.equal(modal?.message, 'Sync the knowledge base?');
      assert.equal(
        modal?.detail,
        'Papers to add: 2\nCards to compute: 3\nEstimated cost: $0.75 (this run stops starting model calls at $5.00)',
      );
      assert.deepEqual(
        modal?.buttons.map((button) => button.title),
        ['Run', 'Cancel'],
      );
      assert.ok(!(await calls()).some((call) => call.includes('sync --budget-usd')));
    });

    it('Sync runs after Run and reports that it finished', async function () {
      this.timeout(60_000);
      answerModals('Run');
      await vscode.commands.executeCommand('acadus.knowledgeBase.sync');
      assert.ok((await calls()).some((call) => call.includes('sync --budget-usd 5.0')));
      assert.ok(mentions('Literature Knowledge Base: Sync finished.'));
    });

    it('Add to Knowledge Base takes the PDF and BibTeX files of the selection and asks first', async function () {
      this.timeout(60_000);
      await mkdir(rel('refs'), { recursive: true });
      const pdf = rel('refs', 'paper one.pdf');
      const txt = rel('refs', 'notes.txt');
      await writeFile(pdf, '%PDF-1.4\n');
      await writeFile(txt, 'notes');
      window.messages.length = 0;
      answerModals('Run');
      const uris = [vscode.Uri.file(pdf), vscode.Uri.file(txt)];
      await vscode.commands.executeCommand('acadus.knowledgeBase.add', uris[0], uris);
      const modal = window.messages.find((request) => request.modal);
      assert.equal(modal?.message, 'Add 1 file(s) to the knowledge base?');
      assert.match(
        modal?.detail ?? '',
        /Files that likely duplicate a paper already there are skipped\./,
      );
      const adds = (await fake.calls()).filter(
        (call) => call.includes('add') && !call.includes('--plan'),
      );
      assert.equal(adds.length, 1);
      assert.ok(adds[0]?.includes(pdf));
      assert.ok(!adds[0]?.includes(txt));
      assert.ok(mentions('Literature Knowledge Base: Added the papers.'));

      // A selection with no PDF or BibTeX file asks nothing.
      window.messages.length = 0;
      await vscode.commands.executeCommand('acadus.knowledgeBase.add', vscode.Uri.file(txt), [
        vscode.Uri.file(txt),
      ]);
      assert.equal(window.messages.length, 0);
    });

    it('Connect Agents lists the steps that were taken', async function () {
      this.timeout(60_000);
      await vscode.commands.executeCommand('acadus.knowledgeBase.connectAgents');
      assert.ok(
        mentions('Claude Code in this project now has the acadus-kb skill and MCP server:'),
        texts().join('\n'),
      );
    });
  });

  describe('a server with shared knowledge bases', () => {
    it('Sign In checks the token and keeps it in the secret store', async function () {
      this.timeout(60_000);
      const answers = [server.url, FAKE_KB_TOKEN];
      window.inputAnswer = () => answers.shift();
      assert.equal(await vscode.commands.executeCommand('acadus.knowledgeBase.signIn'), true);
      assert.ok(mentions('Signed in as alice@example.org; 2 knowledge base(s) readable.'));
      assert.equal(
        await workspace.platform.secrets.get(SecretKeys.kbAccessToken(server.url)),
        FAKE_KB_TOKEN,
      );
      assert.equal(
        workspace.get(KbServerAccountsKey).entry(server.url)?.email,
        'alice@example.org',
      );
    });

    it('Update Subscriptions subscribes the checked knowledge base in acadus-kb.toml', async function () {
      this.timeout(60_000);
      assert.equal(
        await vscode.commands.executeCommand('acadus.knowledgeBase.manageSubscriptions'),
        true,
      );
      const toml = await readFile(rel('literature', 'acadus-kb.toml'), 'utf8');
      assert.match(
        toml,
        new RegExp(`url = "${server.url.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}/kb/hall"`),
      );
      assert.ok(mentions('Subscribed to 1 knowledge base(s), unsubscribed from 0.'));
      const keys = getExtension().exports.shell.contextKeys;
      await waitFor(() => keys.get('acadus.kbHasUpstreams') === true, 10_000);
      assert.equal(keys.get('acadus.kbHasHosted'), true);
    });

    it('Pull lists each subscription with its status', async function () {
      this.timeout(60_000);
      window.messages.length = 0;
      await vscode.commands.executeCommand('acadus.knowledgeBase.pull');
      assert.ok(
        mentions('Literature Knowledge Base: Pull finished.\nhall: pulled'),
        texts().join('\n'),
      );
    });

    it('Open Subscribed Knowledge Base opens its own tab with the token on the server requests only', async function () {
      this.timeout(60_000);
      await vscode.commands.executeCommand('acadus.knowledgeBase.openHosted');
      await waitFor(() => labels().includes('Knowledge Base: hall'), 20_000);
      const hosted = {
        server: server.url,
        slug: 'hall',
        name: 'hall',
      };
      const tab = runtime().tabs.controllerFor(workspace, hosted);
      assert.ok(tab);
      await waitFor(() => tab.tabState.phase === 'ready', 30_000);
      assert.equal(tab.isHosted, true);
      assert.equal(tab.browserUrl(), `${server.url}/kb/hall/`);
      const url = new URL(tab.tabState.src ?? '');
      await fetch(`${url.origin}${url.pathname}api/ping`);
      assert.equal(server.requests.at(-1), `/kb/hall/api/ping Bearer ${FAKE_KB_TOKEN}`);
      // Opening the same one again does not add a tab.
      await vscode.commands.executeCommand('acadus.knowledgeBase.openHosted');
      assert.equal(labels().filter((label) => label === 'Knowledge Base: hall').length, 1);
    });

    it('Sign Out removes the token, and opening the knowledge base again says the person is signed out', async function () {
      this.timeout(60_000);
      answerModals('Sign Out');
      assert.equal(await vscode.commands.executeCommand('acadus.knowledgeBase.signOut'), true);
      assert.equal(
        await workspace.platform.secrets.get(SecretKeys.kbAccessToken(server.url)),
        undefined,
      );
      assert.deepEqual(workspace.get(KbServerAccountsKey).all(), []);
      await waitFor(
        () => getExtension().exports.shell.contextKeys.get('acadus.kbSignedIn') === false,
        10_000,
      );
      await closeAll();
      await waitFor(() => runtime().tabs.openCount() === 0, 10_000);
      await vscode.commands.executeCommand('acadus.knowledgeBase.openHosted');
      const tab = runtime().tabs.controllerFor(workspace, {
        server: server.url,
        slug: 'hall',
        name: 'hall',
      });
      assert.ok(tab);
      await waitFor(() => tab.tabState.phase === 'failed', 20_000);
      assert.equal(tab.tabState.title, 'You are not signed in');
      await closeAll();
    });
  });

  describe('plans, banners and implementation', () => {
    before(() => {
      workspace.get(ImplementationServiceKey).smokeRunner = {
        run: () =>
          Promise.resolve({
            passed: true,
            runId: 'probe-2026-10-31T10-00-00-001',
            message: 'probe-2026-10-31T10-00-00-001',
          }),
      };
    });

    it('Plan from Idea drafts a plan, opens it and shows the draft banner as CodeLenses', async function () {
      this.timeout(60_000);
      engine.reply(planJson);
      window.messages.length = 0;
      await vscode.commands.executeCommand('acadus.implementation.planFromIdea', IDEA);
      const [plan] = await workspace.get(PlanServiceKey).list();
      assert.ok(plan);
      planId = plan.id;
      assert.equal(plan.status, 'draft');
      await waitFor(
        () => vscode.window.activeTextEditor?.document.uri.fsPath === planFile(),
        10_000,
      );
      assert.ok(mentions(`Drafted plan ${planId} for ${IDEA}@2. Edit it, then approve it.`));
      await until(async () => (await lensTitles(planFile())).length === 3, 10_000);
      assert.deepEqual(await lensTitles(planFile()), [
        `Draft plan for ${IDEA}@2. Edit it, then approve it.`,
        'Approve plan',
        'Idea trajectory',
      ]);
    });

    it('Approve Plan asks, approves, and the banner changes to the approved set', async function () {
      this.timeout(60_000);
      window.messages.length = 0;
      answerModals('Approve');
      await vscode.commands.executeCommand('acadus.implementation.approvePlan', target());
      const modal = window.messages.find((request) => request.modal);
      assert.match(
        modal?.detail ?? '',
        new RegExp(`Approve plan ${planId} for ${IDEA}@2, as .+\\?`),
      );
      assert.match(modal?.detail ?? '', /An agent will build exactly what it says\./);
      assert.equal((await workspace.get(PlanServiceKey).load(planId)).status, 'approved');
      assert.ok(mentions(`Plan ${planId} is approved. Use Implement plan to start the agent.`));
      // The open editor reads the file again after the change on disk.
      await until(async () => (await lensTitles(planFile())).length === 5, 15_000);
      assert.deepEqual(await lensTitles(planFile()), [
        `Approved plan for ${IDEA}@2.`,
        'Implement plan',
        'Review the diff',
        'Mark plan implemented',
        'Idea trajectory',
      ]);
    });

    it('Implement Plan runs the agent in a worktree, reports done, and offers the feedback form', async function () {
      this.timeout(120_000);
      engine.behavior = (job, handle) => {
        void (async () => {
          const worktree = job.workspace ?? '';
          await mkdir(path.join(worktree, 'scripts'), { recursive: true });
          await writeFile(path.join(worktree, 'scripts', 'probe.py'), "print('probe')\n");
          await writeFile(path.join(worktree, '.acadus', 'manifest.yaml'), manifestWithProbe);
          const inWorktree = (...args: string[]) =>
            exec('git', ['-c', 'user.useConfigOnly=false', ...args], { cwd: worktree });
          await inWorktree('add', 'scripts/probe.py');
          await inWorktree('commit', '-q', '-m', 'Add the probe script');
          await inWorktree('add', '.acadus/manifest.yaml');
          await inWorktree('commit', '-q', '-m', 'Declare the probe producer');
          handle.complete({ status: 'succeeded', text: summaryJson });
        })().catch((error: unknown) =>
          handle.complete({ status: 'failed', text: '', error: String(error) }),
        );
      };
      window.messages.length = 0;
      answerModals('Implement');
      const running = vscode.commands.executeCommand(
        'acadus.implementation.implementPlan',
        target(),
      );
      // The feedback form opens when the run is done. Closing it files nothing.
      await waitFor(() => runtime().forms.open.length > 0, 90_000);
      const modal = window.messages.find((request) => request.modal);
      assert.equal(modal?.message, `Start an agent on plan ${planId}?`);
      assert.match(modal?.detail ?? '', new RegExp(`Branch: acadus/${planId}\\n`));
      assert.match(
        modal?.detail ?? '',
        /Limits: \d+ minutes, [\d.]+ USD \(where the engine can enforce it\)\./,
      );
      runtime().forms.open[0]?.controller.cancel();
      await running;
      await waitFor(
        () => !labels().some((label) => label.includes('Feed what was learned')),
        10_000,
      );

      const found = await workspace.get(ImplementationServiceKey).findRecord(planId);
      assert.equal(found?.record.state, 'done');
      assert.ok(
        texts().some((text) =>
          text.startsWith(
            `Acadus implementation: Implementation ${found?.record.id} is done: all checks passed on branch acadus/${planId}.`,
          ),
        ),
        texts().join('\n'),
      );
      recordId = found?.record.id ?? '';
    });

    it('Review Implementation opens the branch diff in the review editor', async function () {
      this.timeout(60_000);
      // The command waits for the review editor to close, so it is not awaited until then.
      const running = vscode.commands.executeCommand('acadus.implementation.review', target());
      await waitFor(
        () => labels().some((label) => label === `Implementation of ${planId}`),
        20_000,
      );
      await closeAll();
      await running;
    });

    it('does not offer Mark plan implemented while the branch is not merged', async function () {
      this.timeout(30_000);
      window.messages.length = 0;
      workspace.platform.events.emit('gitChanged');
      workspace.platform.events.emit('gitChanged');
      await sleep(1500);
      assert.ok(!mentions('is merged.'), texts().join('\n'));
    });

    it('offers it once after the merge, and the plan is marked implemented without a question', async function () {
      this.timeout(60_000);
      await git('merge', '--no-ff', '-m', 'Merge the probe', `acadus/${planId}`);
      window.messages.length = 0;
      window.answer = (request) =>
        !request.modal && request.message.includes('is merged.')
          ? request.buttons.find((button) => button.title === 'Mark plan implemented')?.title
          : undefined;
      workspace.platform.events.emit('gitChanged');
      await until(
        async () => (await workspace.get(PlanServiceKey).load(planId)).status === 'implemented',
        20_000,
      );
      assert.ok(mentions(`Acadus implementation: The branch of plan ${planId} is merged.`));
      assert.ok(mentions(`Plan ${planId} is marked implemented.`));
      assert.ok(!window.messages.some((request) => request.modal), 'a merged plan asks nothing');

      // Once per session: more changes do not offer it again.
      const offers = () =>
        window.messages.filter((request) => request.message.includes('is merged.')).length;
      const before = offers();
      workspace.platform.events.emit('gitChanged');
      await sleep(1000);
      assert.equal(offers(), before);
      assert.equal(
        (await new GitWork(workspace.platform.process, workspace.root).head()) !== undefined,
        true,
      );
    });

    it('the banner of the merged plan shows its status, and the record that came with the merge has its own', async function () {
      this.timeout(30_000);
      await until(async () => (await lensTitles(planFile())).length === 2, 15_000);
      assert.deepEqual(await lensTitles(planFile()), [
        `Plan for ${IDEA}@2 (implemented).`,
        'Idea trajectory',
      ]);
      const record = rel('.acadus', 'implementations', `${recordId}.json`);
      await access(record);
      assert.deepEqual(await lensTitles(record), [
        `Implementation of plan ${planId} for ${IDEA}@2 (done).`,
        'Idea trajectory',
      ]);
    });
  });

  describe('the trajectory of an idea', () => {
    it('Idea Trajectory on a plan file opens one panel for its idea, with the plan and the versions on the timeline', async function () {
      this.timeout(60_000);
      await vscode.commands.executeCommand(
        'acadus.trajectory.showForFile',
        vscode.Uri.file(planFile()),
      );
      await waitFor(() => labels().includes('Trajectory: trust-probe-l5hip2'), 20_000);
      const panel = runtime().trajectories.controllerFor(IDEA);
      assert.ok(panel);
      const kinds = panel.trajectory.events.map((event) => event.kind);
      assert.ok(kinds.includes('version'), kinds.join(', '));
      assert.ok(kinds.includes('plan'), kinds.join(', '));
    });

    it('a row opens its targets: the first directly, and the one picked from the menu command', async function () {
      this.timeout(60_000);
      const panel = runtime().trajectories.controllerFor(IDEA);
      assert.ok(panel);
      const index = panel.trajectory.events.findIndex((event) => event.kind === 'plan');
      assert.ok(index >= 0);
      assert.equal(await panel.openTarget(index), true);
      await waitFor(
        () => vscode.window.activeTextEditor?.document.uri.fsPath === planFile(),
        10_000,
      );
      const noTarget = panel.trajectory.events.findIndex((event) => event.targets.length === 0);
      if (noTarget >= 0) assert.equal(await panel.openFromMenu(noTarget), false);
      assert.equal(
        await vscode.commands.executeCommand('acadus.trajectory.openTarget', {
          ideaId: IDEA,
          eventIndex: index,
        }),
        true,
      );
    });

    it('showing the same idea again from the record file or the chooser reuses its panel', async function () {
      this.timeout(60_000);
      await vscode.commands.executeCommand(
        'acadus.trajectory.showForFile',
        vscode.Uri.file(planFile()),
      );
      await vscode.commands.executeCommand('acadus.trajectory.reload', IDEA);
      // The manifest names no idea: the chooser lists the ideas of the knowledge base, and the first is this one.
      await vscode.window.showTextDocument(vscode.Uri.file(rel('.acadus', 'manifest.yaml')));
      await vscode.commands.executeCommand('acadus.trajectory.show');
      await sleep(500);
      assert.equal(runtime().trajectories.openCount(), 1);
      assert.equal(labels().filter((label) => label.startsWith('Trajectory:')).length, 1);
    });

    it('an experiment target is revealed in the Experiments view, and opens the file when the view cannot show it', async function () {
      this.timeout(60_000);
      await mkdir(rel('.acadus', 'experiments'), { recursive: true });
      await writeFile(
        rel('.acadus', 'experiments', 'sweep.yaml'),
        'id: sweep\nproducer: existing\n',
      );
      // Under acadus-exp the view lists the experiment and the reveal selects it.
      assert.equal(
        await vscode.commands.executeCommand('acadus.experiments.reveal', {
          experimentId: 'sweep',
        }),
        true,
      );
      // Under the built-in runner the view lists no experiment and the reveal says so.
      await workspace.platform.settings.update('acadus.runner.kind', 'built-in', 'workspace');
      assert.equal(
        await vscode.commands.executeCommand('acadus.experiments.reveal', {
          experimentId: 'sweep',
        }),
        false,
      );
      await closeAll();
      const environment = trajectoryEnvironment(getExtension().exports.shell, workspace);
      await openTrajectoryTarget(environment, { type: 'experiment', id: 'sweep', label: 'x' });
      await waitFor(
        () =>
          vscode.window.activeTextEditor?.document.uri.fsPath ===
          rel('.acadus', 'experiments', 'sweep.yaml'),
        10_000,
      );
      // An experiment that has no file and is not in the view is reported as absent.
      assert.equal(await environment.showExperiment('missing'), false);
    });

    it('a file that names no idea says so', async function () {
      this.timeout(30_000);
      window.messages.length = 0;
      await vscode.commands.executeCommand(
        'acadus.trajectory.showForFile',
        vscode.Uri.file(rel('.acadus', 'manifest.yaml')),
      );
      assert.ok(mentions('Idea trajectory: This file does not name an idea.'), texts().join('\n'));
    });
  });

  describe('the tab opener of the tools of the MCP host', () => {
    it('acadus_kb_open shows its page in the knowledge base tab', async function () {
      this.timeout(60_000);
      await closeAll();
      await waitFor(() => runtime().tabs.openCount() === 0, 10_000);
      const opened = await new KnowledgeBaseOps(workspace).open('paper', 'lovelace2024');
      assert.equal(opened.route, 'paper/lovelace2024');
      await waitFor(() => labels().some((label) => label.startsWith('Knowledge Base')), 20_000);
      await waitFor(
        () => runtime().tabs.controllerFor(workspace)?.currentRoute === 'paper/lovelace2024',
        10_000,
      );
      assert.equal(runtime().tabs.openCount(), 1);
    });

    it('showing a trajectory through it opens the panel of the idea', async function () {
      this.timeout(60_000);
      await closeAll();
      await workspace.get(KbTabOpenerKey).openTrajectory(IDEA);
      await waitFor(() => labels().includes('Trajectory: trust-probe-l5hip2'), 20_000);
      assert.equal(runtime().trajectories.openCount(), 1);
    });
  });

  describe('Discuss this result', () => {
    const facts = {
      resultId: 'result-fake-nk2cvj',
      outcome: 'supports',
      statement: 'It held.',
      message: 'Recorded result-fake-nk2cvj.',
    };

    it('starts a session, opens it in the tab and sends nothing when the person says not now', async function () {
      this.timeout(60_000);
      window.messages.length = 0;
      window.answer = (request) => {
        if (!request.modal && request.message.startsWith('Result recorded'))
          return 'Discuss this result';
        if (request.modal) return 'Not now';
        return undefined;
      };
      await vscode.commands.executeCommand('acadus.discussResult', facts);
      await waitFor(() => mentions('without the result in it. Nothing was sent.'), 20_000);
      const confirm = window.messages.find((request) => request.modal);
      assert.equal(confirm?.message, 'Send the result as a turn');
      assert.match(confirm?.detail ?? '', /costs money: about \$0\.06 by acadus-kb's estimate/);
      assert.deepEqual(
        confirm?.buttons.map((button) => button.title),
        ['Send', 'Not now'],
      );
      assert.deepEqual(await fake.sayCalls(), []);
      await waitFor(
        () =>
          runtime()
            .tabs.controllerFor(workspace)
            ?.currentRoute.startsWith('x/ideation/session/') === true,
        20_000,
      );
    });

    it('sends the result as the first turn after Send', async function () {
      this.timeout(60_000);
      window.messages.length = 0;
      window.answer = (request) => (request.modal ? 'Send' : undefined);
      await vscode.commands.executeCommand('acadus.discussResult', {
        ...facts,
        message: undefined,
      });
      await waitFor(() => mentions('Sent the result as the first turn of'), 20_000);
      assert.equal((await fake.sayCalls()).length, 1);
    });
  });

  describe('plans from the palette and from a CodeLens', () => {
    const plans = () => workspace.get(PlanServiceKey);
    const file = (id: string) => rel('.acadus', 'plans', `${id}.md`);

    it('the palette Approve Plan takes the plan file open in the editor, not the first plan listed', async function () {
      this.timeout(60_000);
      const base = await plans().load(planId);
      // The newer plan is listed first, so a chooser that took the first entry would approve it.
      await plans().write({
        ...base,
        id: 'plan-newer-aaaaaa',
        status: 'draft',
        createdAt: '2026-11-20T10:00:00Z',
        approvedAt: null,
        approvedBy: null,
      });
      await plans().write({
        ...base,
        id: 'plan-older-bbbbbb',
        status: 'draft',
        createdAt: '2026-11-10T10:00:00Z',
        approvedAt: null,
        approvedBy: null,
      });
      await vscode.window.showTextDocument(vscode.Uri.file(file('plan-older-bbbbbb')));
      window.messages.length = 0;
      answerModals('Approve');
      await vscode.commands.executeCommand('acadus.implementation.approvePlan');
      assert.equal((await plans().load('plan-older-bbbbbb')).status, 'approved');
      assert.equal((await plans().load('plan-newer-aaaaaa')).status, 'draft');
      const modal = window.messages.find((request) => request.modal);
      assert.match(modal?.detail ?? '', /Approve plan plan-older-bbbbbb for/);
    });

    it('the CodeLens Approve saves the edit on screen first, so that plan is the one approved', async function () {
      this.timeout(60_000);
      const base = await plans().load(planId);
      await plans().write({
        ...base,
        id: 'plan-typed-cccccc',
        status: 'draft',
        brief: '',
        approvedAt: null,
        approvedBy: null,
      });
      const uri = vscode.Uri.file(file('plan-typed-cccccc'));
      const document = await vscode.workspace.openTextDocument(uri);
      await vscode.window.showTextDocument(document);
      const at = document.getText().indexOf('## Brief');
      const edit = new vscode.WorkspaceEdit();
      edit.insert(
        uri,
        document.positionAt(at + '## Brief\n\n'.length),
        'Typed in the editor, not saved.',
      );
      assert.ok(await vscode.workspace.applyEdit(edit));
      assert.equal(document.isDirty, true);
      window.messages.length = 0;
      answerModals('Approve');
      await vscode.commands.executeCommand(
        'acadus.implementation.approvePlan',
        target('plan-typed-cccccc'),
      );
      const approved = await plans().load('plan-typed-cccccc');
      assert.equal(approved.status, 'approved');
      assert.match(approved.brief, /Typed in the editor, not saved\./);
      assert.equal(document.isDirty, false);
      assert.ok(!texts().some((text) => text.includes('empty brief')), texts().join('\n'));
    });
  });
});
