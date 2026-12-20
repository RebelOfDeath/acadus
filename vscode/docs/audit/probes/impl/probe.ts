/* eslint-disable */
// Implementation flow probe (IMP-xx) on a temporary copy of iris-classification, in a real VS Code window.
// PROBE_MODE=full|nocommit|nogit, PROBE_SCRATCH=<scratch dir with tool/ and worktrees/>.
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import {
  AgentEngineRegistryKey,
  AgentServiceKey,
  GitWork,
  ImplementationServiceKey,
  PlanServiceKey,
  renderPlan,
  type Plan,
} from '@acadus/core';
import { FakeAcadusKb, FakeAgentEngine } from '@acadus/core/testing';

const exec = promisify(execFile);
const MODE = process.env.PROBE_MODE ?? 'full';
const SCRATCH = process.env.PROBE_SCRATCH!;
const IDEA = 'idea-trust-probe-l5hip2';
const log = (...a: unknown[]) => console.log('PROBE', ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => Promise<boolean> | boolean, ms: number, what: string) {
  const t = Date.now();
  while (!(await cond())) {
    if (Date.now() - t > ms) throw new Error('timeout: ' + what);
    await sleep(50);
  }
}

export async function run(): Promise<void> {
  const ext = vscode.extensions.getExtension('JetBrains-Research.acadus')!;
  await ext.activate();
  const shell = (ext.exports as any).shell;
  await shell.workspaces.ready;
  const folder = vscode.workspace.workspaceFolders![0]!.uri.fsPath;
  const ws = shell.workspaces.list().find((w: any) => w.root === folder);
  if (!ws) throw new Error('no workspace');
  await FakeAcadusKb.create(path.join(SCRATCH, 'tool'), { version: '2.1.0' });
  const engine = new FakeAgentEngine();
  ws.get(AgentEngineRegistryKey).register(engine);
  const resolved = await ws.get(AgentServiceKey).resolve('plan');
  if (resolved.engineId !== 'fake') throw new Error('ABORT: the plan role resolves to ' + resolved.engineId + ', not the fake engine');

  // Substitute the window port: record messages, answer modals.
  const messages: any[] = [];
  let answer: (r: any) => string | undefined = () => undefined;
  const win = {
    messages,
    showMessage: (r: any) => { messages.push(r); return Promise.resolve(answer(r)); },
    showQuickPick: (r: any) => { win.picks.push(r); return Promise.resolve(r.entries[0] ? [r.entries[0].index] : undefined); },
    picks: [] as any[],
    showInput: () => Promise.resolve(undefined),
    withProgress: (r: any, work: any) => { win.progress.push(r); return work(() => undefined, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) }); },
    progress: [] as any[],
    showDiff: () => Promise.resolve(),
    log: () => {},
  };
  // use the extension's RecordingWindow-like substitute
  const restore = shell.platform.window.substitute(win);
  const texts = () => messages.map((m) => [m.message, m.detail].filter(Boolean).join('\n'));
  const modalOk = (btn: string) => (answer = (r) => (r.modal ? r.buttons.find((b: any) => b.title === btn)?.title : undefined));

  const git = (...args: string[]) => exec('git', ['-c', 'user.useConfigOnly=false', ...args], { cwd: folder });
  const plans = ws.get(PlanServiceKey);

  const plan: Plan = {
    id: 'plan-trust-probe-m4n8r1',
    idea: { idea: IDEA, version: 2, kb: null },
    status: 'approved',
    createdAt: '2026-11-26T10:00:00Z',
    approvedAt: '2026-11-26T10:05:00Z',
    approvedBy: 'tester',
    title: 'Trust probe',
    brief: 'Build a probe producer.',
    approach: '1. Add scripts/probe.py.',
    acceptanceCriteria: ['The probe runs'],
    smoke: { producer: 'probe', target: null, params: {} },
    outOfScope: [],
  };

  if (MODE === 'palette') {
    // IMP-07: Approve Plan from the Command Palette with one of two draft plans open in the editor.
    await mkdir(path.join(folder, '.acadus', 'plans'), { recursive: true });
    const a: Plan = { ...plan, id: 'plan-alpha-aaaaaa', status: 'draft', approvedAt: null, approvedBy: null, title: 'Alpha' };
    const b: Plan = { ...plan, id: 'plan-beta-bbbbbb', status: 'draft', approvedAt: null, approvedBy: null, title: 'Beta' };
    for (const p of [a, b]) await writeFile(path.join(folder, '.acadus', 'plans', p.id + '.md'), renderPlan(p));
    await vscode.window.showTextDocument(vscode.Uri.file(path.join(folder, '.acadus', 'plans', b.id + '.md')));
    messages.length = 0;
    modalOk('Approve');
    await vscode.commands.executeCommand('acadus.implementation.approvePlan');
    log('palette approve with plan-beta open: picks=', JSON.stringify(win.picks.map((p: any) => ({ title: p.title, entries: p.entries.map((e: any) => e.label) }))));
    log('palette approve messages:', JSON.stringify(texts()));
    restore.dispose();
    return;
  }
  if (MODE === 'dirty') {
    // IMP-07: a draft plan whose brief is being edited (unsaved) when the person clicks Approve plan in the lens.
    await mkdir(path.join(folder, '.acadus', 'plans'), { recursive: true });
    const a: Plan = { ...plan, id: 'plan-alpha-aaaaaa', status: 'draft', approvedAt: null, approvedBy: null, title: 'Alpha', brief: '' };
    const file = path.join(folder, '.acadus', 'plans', a.id + '.md');
    await writeFile(file, renderPlan(a));
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    await vscode.window.showTextDocument(doc);
    const text = doc.getText();
    const at = text.indexOf('## Brief\n\n') + '## Brief\n\n'.length;
    const edit = new vscode.WorkspaceEdit();
    edit.insert(doc.uri, doc.positionAt(at), 'Write the brief that the person just typed.');
    await vscode.workspace.applyEdit(edit);
    log('document dirty before approve:', doc.isDirty);
    messages.length = 0;
    modalOk('Approve');
    // exactly what the CodeLens passes
    await vscode.commands.executeCommand('acadus.implementation.approvePlan', { workspace: folder, planId: a.id });
    log('approve messages:', JSON.stringify(texts()));
    await sleep(500);
    log('disk status line:', (await readFile(file, 'utf8')).split('\n').find((l) => l.startsWith('status:')));
    log('disk has the typed brief:', (await readFile(file, 'utf8')).includes('just typed'));
    log('document dirty after:', doc.isDirty, 'doc has typed brief:', doc.getText().includes('just typed'), 'doc status:', doc.getText().split('\n').find((l) => l.startsWith('status:')));
    restore.dispose();
    return;
  }
  if (MODE === 'feedback') {
    // IMP-16 to IMP-18 in the real window: implement with a summary that has a revised statement, answer the form
    // as the webview would (one draft kept, edited), and read what acadus-kb was asked to file.
    const kb = await FakeAcadusKb.create(path.join(SCRATCH, 'tool'), { version: '2.1.0' });
    await mkdir(path.join(folder, '.acadus', 'plans'), { recursive: true });
    await writeFile(path.join(folder, '.acadus', 'plans', plan.id + '.md'), renderPlan(plan));
    engine.behavior = (job, handle) => {
      void (async () => {
        const wt = job.workspace!;
        await mkdir(path.join(wt, 'scripts'), { recursive: true });
        await writeFile(path.join(wt, 'scripts', 'probe.py'), "print('probe')\n");
        const manifest = await readFile(path.join(wt, '.acadus', 'manifest.yaml'), 'utf8');
        await writeFile(path.join(wt, '.acadus', 'manifest.yaml'), manifest + `  - id: probe\n    script: scripts/probe.py\n    artifacts:\n      - {id: probe_m, kind: value, path: results/probe_m.json, selector: "$.m"}\n    tests:\n      - idea: ${IDEA}\n        version: 2\n`);
        const g = (...a: string[]) => exec('git', ['-c', 'user.useConfigOnly=false', ...a], { cwd: wt });
        await g('add', '-A'); await g('commit', '-q', '-m', 'Add the probe');
        handle.complete({ status: 'succeeded', text: JSON.stringify({ summary: 'ok', deviations: ['d1'], assumptions_changed: ['a1'], hard: ['h1'], revised_statement: 'A better statement.' }) });
      })().catch((e) => handle.complete({ status: 'failed', text: '', error: String(e) }));
    };
    // The plan file is untracked; the flow commits it.
    modalOk('Implement');
    const forms = () => ((shell as any)[Symbol.for('acadus.kb.runtime')]?.forms?.open ?? []) as any[];
    const running = vscode.commands.executeCommand('acadus.implementation.implementPlan', { workspace: folder, planId: plan.id });
    await until(() => forms().length > 0, 120000, 'feedback form');
    const form = forms()[0];
    const init = form.controller.init;
    log('form init kind:', init?.kind, 'drafts:', JSON.stringify(init?.data?.drafts));
    // Keep draft 1 (the question), edited; drop draft 0 (the edit).
    form.controller.finish({ drafts: [{ index: 1, label: 'Edited title', statement: 'Edited statement', rationale: 'Edited why' }] });
    await running;
    await sleep(500);
    log('proposal calls:', JSON.stringify(await kb.proposalCalls()));
    const found = await ws.get(ImplementationServiceKey).findRecord(plan.id);
    log('record suggestions:', JSON.stringify(found?.record.suggestions));
    const gl = await exec('git', ['log', '--format=%s', '-n', '3'], { cwd: found!.dir });
    log('worktree log:', JSON.stringify(gl.stdout.split('\n').filter(Boolean)));
    log('messages:', JSON.stringify(texts()));
    restore.dispose();
    return;
  }
  if (MODE !== 'full') {
    // IMP-01: no commits or no repository, through the command.
    await mkdir(path.join(folder, '.acadus', 'plans'), { recursive: true });
    await writeFile(path.join(folder, '.acadus', 'plans', plan.id + '.md'), renderPlan(plan));
    messages.length = 0;
    modalOk('Implement');
    await vscode.commands.executeCommand('acadus.implementation.implementPlan', { workspace: folder, planId: plan.id });
    log(MODE, 'messages:', JSON.stringify(texts()));
    const branches = await exec('git', ['branch', '--list'], { cwd: folder }).then((r) => r.stdout, () => '(no git)');
    log(MODE, 'branches after:', JSON.stringify(branches));
    log(MODE, 'worktrees dir:', JSON.stringify(await readdir(path.join(SCRATCH, 'worktrees'))));
    restore.dispose();
    return;
  }

  // ---- full mode ----
  // Settings (IMP-26)
  const cfg = vscode.workspace.getConfiguration('acadus');
  for (const k of ['implementation.worktreeRoot', 'implementation.timeoutMinutes', 'implementation.maxCostUsd', 'implementation.mcp.ide', 'implementation.mcp.kb', 'implementation.mcp.exp']) {
    const i = cfg.inspect(k)!;
    log('setting', k, 'default=', JSON.stringify(i.defaultValue), 'effective=', JSON.stringify(cfg.get(k)));
  }
  const impl = ws.get(ImplementationServiceKey);
  log('default worktree path (setting cleared) would be', await impl.worktreePath(plan.id));

  // Plan from idea through the command with the fake KB and fake engine (IMP-04/05).
  engine.reply(JSON.stringify({
    title: 'Trust calibration probe',
    brief: 'Build a probe that compares calibration.',
    approach: ['Add scripts/probe.py.', 'Declare the producer.'],
    acceptance_criteria: ['The probe writes results/m.json'],
    smoke: { producer: 'Probe', target: null, params: [] },
    out_of_scope: ['Changing the manuscript'],
  }));
  messages.length = 0;
  await vscode.commands.executeCommand('acadus.implementation.planFromIdea', IDEA);
  const [drafted] = await plans.list();
  log('planFromIdea ->', drafted?.id, drafted?.status, 'messages:', JSON.stringify(texts()));
  log('plan file:\n' + (await readFile(path.join(folder, '.acadus', 'plans', drafted!.id + '.md'), 'utf8')));
  log('job prompt placeholders left:', /\{\{/.test(engine.submitted[0]!.job.prompt));
  log('planning job: role', engine.submitted[0]!.job.role, 'kind', engine.submitted[0]!.job.kind, 'profile', engine.submitted[0]!.job.permissions.profile);
  log('languages line in prompt:', JSON.stringify(engine.submitted[0]!.job.prompt.split('\n').filter((l: string) => /^- (Python|LaTeX|Shell)/.test(l))));
  const planId = drafted!.id;

  // The real acceptance: the plan file lens row.
  const planUri = vscode.Uri.file(path.join(folder, '.acadus', 'plans', planId + '.md'));
  await vscode.workspace.openTextDocument(planUri);
  const lenses = async (u: vscode.Uri) => ((await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', u)) ?? []).map((l) => l.command?.title);
  log('lenses (draft):', JSON.stringify(await lenses(planUri)));

  // Approve with modal; refuses nothing; then banner.
  messages.length = 0;
  modalOk('Approve');
  await vscode.commands.executeCommand('acadus.implementation.approvePlan', { workspace: folder, planId });
  log('approve messages:', JSON.stringify(texts()), 'status', (await plans.load(planId)).status);

  // The plan file is untracked: implement must commit it ("Add plan").  Declare producer in the fake agent.
  engine.behavior = (job, handle) => {
    void (async () => {
      const wt = job.workspace!;
      await mkdir(path.join(wt, 'scripts'), { recursive: true });
      await writeFile(path.join(wt, 'scripts', 'probe.py'), "print('probe')\n");
      const manifest = await readFile(path.join(wt, '.acadus', 'manifest.yaml'), 'utf8');
      await writeFile(path.join(wt, '.acadus', 'manifest.yaml'), manifest + `  - id: probe\n    script: scripts/probe.py\n    artifacts:\n      - {id: probe_m, kind: value, path: results/probe_m.json, selector: "$.m"}\n    tests:\n      - idea: ${IDEA}\n        version: 2\n`);
      await writeFile(path.join(wt, 'LEFTOVER.txt'), 'left uncommitted\n');
      const g = (...a: string[]) => exec('git', ['-c', 'user.useConfigOnly=false', ...a], { cwd: wt });
      await g('add', 'scripts/probe.py'); await g('commit', '-q', '-m', 'Add the probe script');
      handle.complete({ status: 'succeeded', text: JSON.stringify({ summary: 'ok', deviations: ['d1'], assumptions_changed: ['a1'], hard: ['h1'], revised_statement: '' }) });
    })().catch((e) => handle.complete({ status: 'failed', text: '', error: String(e) }));
  };
  messages.length = 0;
  modalOk('Implement');
  const forms = () => ((shell as any)[Symbol.for('acadus.kb.runtime')]?.forms?.open ?? []) as any[];
  const running = vscode.commands.executeCommand('acadus.implementation.implementPlan', { workspace: folder, planId });
  await until(() => forms().length > 0 || (running as any) === undefined, 120000, 'feedback form');
  const modal = messages.find((m) => m.modal);
  log('implement modal:', JSON.stringify({ title: modal?.title, message: modal?.message, detail: modal?.detail }));
  const form = forms()[0];
  log('feedback form data:', JSON.stringify(form?.data ?? Object.keys(form ?? {})));
  form?.controller.cancel();
  await running;
  const found = await impl.findRecord(planId);
  log('record:', JSON.stringify(found?.record));
  log('outcome messages:', JSON.stringify(texts().filter((t) => !t.startsWith('Start an agent'))));
  const wt = found!.dir;
  const gl = await exec('git', ['log', '--format=%h %s', '-n', '10'], { cwd: wt });
  log('worktree log:\n' + gl.stdout);
  const body = await exec('git', ['log', '--format=%B', 'main..HEAD'], { cwd: wt });
  log('attribution in commit bodies:', /co-authored|claude|anthropic|assistant|AI/i.test(body.stdout));
  log('main log:\n' + (await exec('git', ['log', '--format=%h %s', '-n', '5'], { cwd: folder })).stdout);
  log('worktree dirty after:', JSON.stringify((await exec('git', ['status', '--porcelain'], { cwd: wt })).stdout));
  const job = engine.submitted.at(-1)!.job;
  log('implement job:', JSON.stringify({ role: job.role, kind: job.kind, profile: job.permissions.profile, denied: job.permissions.deniedTools, mcp: job.mcp?.map((m: any) => m.name + ':' + m.type + (m.args ? ' ' + m.args.join(' ') : '')), limits: job.limits, cwd: job.workspace, hasEnv: !!job.env }));
  log('summary file:', JSON.stringify((await readdir(path.join(folder, '.acadus', 'agent-jobs'))).filter((f) => f.includes('summary'))));

  // Review (IMP-19): review editor labels.
  messages.length = 0;
  const reviewing = vscode.commands.executeCommand('acadus.implementation.review', { workspace: folder, planId });
  await until(() => vscode.window.tabGroups.all.some((g) => g.tabs.some((t) => t.label === `Implementation of ${planId}`)), 20000, 'review tab');
  log('review tab labels:', JSON.stringify(vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((t) => t.label))));
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  await reviewing;

  // Mark implemented while not merged: should ask (IMP-20).
  messages.length = 0;
  modalOk('__none__');
  await vscode.commands.executeCommand('acadus.implementation.markImplemented', { workspace: folder, planId });
  log('mark (unmerged) messages:', JSON.stringify(messages.map((m) => ({ modal: m.modal, message: m.message, buttons: m.buttons?.map((b: any) => b.title) }))));
  log('status still', (await plans.load(planId)).status);

  // Real external merge, as from a terminal (IMP-21): no manual gitChanged.
  messages.length = 0;
  answer = (r) => (!r.modal && r.message.includes('is merged.') ? r.buttons.find((b: any) => b.title === 'Mark plan implemented')?.title : undefined);
  const t0 = Date.now();
  await exec('git', ['-c', 'user.useConfigOnly=false', 'merge', '--no-ff', '-m', 'Merge probe', `acadus/${planId}`], { cwd: folder });
  let offered = false;
  try { await until(() => texts().some((t) => t.includes('is merged.')), 20000, 'merge offer'); offered = true; } catch {}
  log('external merge offer appeared:', offered, 'after ms', Date.now() - t0, JSON.stringify(texts()));
  await sleep(1500);
  log('plan status after:', (await plans.load(planId)).status);
  restore.dispose();
}
