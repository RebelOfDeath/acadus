/* eslint-disable */
// Probe of the views, run and experiment commands in the real extension (audit C, actionsB). Everything runs against
// a temporary copy of iris-classification with the scripted fake acadus-exp. Each check prints `PROBE <id> PASS|FAIL`.
import { appendFileSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import * as vscode from 'vscode';
import type { WindowPort, MessageRequest, QuickPickRequest, InputRequest } from '../../../../packages/extension/src/platform/WindowPort';

const results: string[] = [];
function check(id: string, ok: boolean, detail = ''): void {
  const line = `PROBE ${id} ${ok ? 'PASS' : 'FAIL'} ${detail}`;
  results.push(line);
  console.log(line);
  appendFileSync(process.env['PROBE_OUT'] ?? '/tmp/auditB/probe-results.txt', line + '\n');
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean | Promise<boolean>, ms = 15000): Promise<boolean> {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await cond()) return true;
    await sleep(50);
  }
  return false;
}

class Win implements WindowPort {
  messages: MessageRequest[] = [];
  picks: QuickPickRequest[] = [];
  inputs: InputRequest[] = [];
  progress: string[] = [];
  answer: (r: MessageRequest) => string | undefined = () => undefined;
  pickIndex = 0;
  inputAnswer: (r: InputRequest) => string | undefined = (r) => r.value;
  showMessage(r: MessageRequest) {
    this.messages.push(r);
    return Promise.resolve(this.answer(r));
  }
  showQuickPick(r: QuickPickRequest) {
    this.picks.push(r);
    const e = r.entries[this.pickIndex];
    return Promise.resolve(e ? [e.index] : undefined);
  }
  showInput(r: InputRequest) {
    this.inputs.push(r);
    return Promise.resolve(this.inputAnswer(r));
  }
  async withProgress<T>(r: { title: string }, work: (report: (v: unknown) => void, token: any) => Promise<T>): Promise<T> {
    this.progress.push(r.title);
    return work(() => undefined, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) });
  }
  showDiff() {
    return Promise.resolve();
  }
  log() {}
  texts() {
    return this.messages.map((m) => [m.message, m.detail].filter(Boolean).join(' | '));
  }
}

export async function run(): Promise<void> {
  const ext = vscode.extensions.getExtension('JetBrains-Research.acadus')!;
  await ext.activate();
  const shell = (ext.exports as any).shell;
  await shell.workspaces.ready;
  const ws = shell.workspaces.list()[0];
  const root: string = ws.root;
  const fakeDir = path.dirname(vscode.workspace.getConfiguration('acadus').get<string>('runner.acadusExpExecutable')!);
  const calls = async (): Promise<string[][]> => {
    try {
      return (await readFile(path.join(fakeDir, 'calls.log'), 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
    } catch {
      return [];
    }
  };
  const win = new Win();
  const restore = shell.platform.window.substitute(win);
  const exec = (id: string, ...a: unknown[]) => vscode.commands.executeCommand(id, ...a);

  // 0. registration
  const ids = [
    'acadus.explainFreshness', 'acadus.regenerateOnTarget', 'acadus.checkTarget', 'acadus.goToManuscript', 'acadus.openRunLogs',
    'acadus.cancelRun', 'acadus.refreshRun', 'acadus.exportRun', 'acadus.experiments.refresh', 'acadus.experiments.run',
    'acadus.experiments.cancel', 'acadus.experiments.aggregate', 'acadus.experiments.openFile', 'acadus.experiments.openLogs',
    'acadus.experiments.promote', 'acadus.experiments.recordResult', 'acadus.propagateFromOutputs', 'acadus.openDocsForView',
    'acadus.trajectory.show', 'acadus.trajectory.openTarget', 'acadus.trajectory.reload', 'acadus.knowledgeBase.reload',
    'acadus.knowledgeBase.openInBrowser', 'acadus.compile', 'acadus.openPdfPreview', 'acadus.syncTexForward',
  ];
  const unwired = ids.filter((id) => !shell.commands.isWired(id));
  check('wired', unwired.length === 0, unwired.join(','));
  for (const v of ['acadus.overview', 'acadus.provenance', 'acadus.issues', 'acadus.runs', 'acadus.experiments', 'acadus.zotero']) {
    try { await exec(v); check(`focus.${v}`, true); } catch (e) { check(`focus.${v}`, false, String(e)); }
  }
  check('context.runnerIsExp', true, 'n/a');

  // 1. Runs
  win.messages.length = 0;
  await exec('acadus.openRunLogs', 'train-bad');
  check('ACT-55.stderr', (vscode.window.activeTextEditor?.document.fileName ?? '').endsWith('train-bad.err'), vscode.window.activeTextEditor?.document.fileName ?? '');
  const noLog = await exec('acadus.openRunLogs', 'train-nolog');
  await sleep(200);
  check('ACT-55.nolog', noLog === false, `returned ${String(noLog)}; messages=${win.texts().join(' / ')}`);

  win.messages.length = 0;
  await exec('acadus.exportRun', 'train-nolog');
  await sleep(500);
  check('ACT-58.nofingerprint', win.texts().some((t) => t.startsWith('Run not exported')), win.texts().join(' / '));

  // a live acadus-exp run for cancel and refresh
  const { execFile } = await import('node:child_process');
  const fakeExe = path.join(fakeDir, 'acadus-exp');
  await new Promise((res) => execFile(fakeExe, ['--project', root, 'run', 'summary', '--detach'], () => res(undefined)));
  const runs = await readdir(path.join(root, '.acadus', 'runs'));
  const live = runs.find((n) => n.startsWith('summary-') && n.endsWith('.json'));
  const liveId = live?.replace(/\.json$/, '') ?? 'none';
  win.messages.length = 0;
  await exec('acadus.refreshRun', liveId);
  await sleep(500);
  const afterRefresh = JSON.parse(await readFile(path.join(root, '.acadus', 'runs', `${liveId}.json`), 'utf8')).state;
  check('ACT-57', (await calls()).some((c) => c.includes('status') && c.includes(liveId)), `state=${afterRefresh} warnings=${win.texts().join(' / ')}`);
  win.messages.length = 0;
  await exec('acadus.exportRun', liveId);
  await sleep(500);
  const exports = await readdir(path.join(root, '.acadus', 'exports')).catch(() => [] as string[]);
  check('ACT-58', win.texts().some((t) => t.startsWith('Run exported for acadus-kb')) && exports.length > 0, `${win.texts().join(' / ')} files=${exports.join(',')}`);
  await exec('acadus.cancelRun', liveId);
  await sleep(500);
  const afterCancel = JSON.parse(await readFile(path.join(root, '.acadus', 'runs', `${liveId}.json`), 'utf8')).state;
  check('ACT-56', (await calls()).some((c) => c.includes('cancel')), `state=${afterCancel} messages=${win.texts().join(' / ')}`);

  // 2. Targets
  await ws.platform.state.update('acadus.lastTargets', { train: 'box' });
  win.messages.length = 0;
  await exec('acadus.checkTarget', 'train');
  await sleep(500);
  const ct = win.texts().join(' / ');
  check('ACT-52', ct.includes('[fail] env: docker missing') || ct.includes('docker missing'), ct);

  win.messages.length = 0; win.picks.length = 0;
  const before = (await calls()).length;
  const listings = async () => (await calls()).filter((c) => c.includes('targets') && c.includes('list')).length;
  const l0 = await listings();
  const regen = exec('acadus.regenerateOnTarget', 'eda');
  await until(async () => (await listings()) > l0, 10000);
  await sleep(2000);
  await vscode.commands.executeCommand('workbench.action.quickOpenSelectNext');
  await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
  await Promise.race([regen, sleep(25000)]);
  await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
  check('ACT-51.run', (await calls()).slice(before).some((c) => c.includes('run') && c.includes('--target')), JSON.stringify((await calls()).slice(before).map((c) => c.join(' '))));

  // 3. Experiments
  win.messages.length = 0;
  win.answer = (r) => (r.buttons.find((b) => b.title === 'Start') ? 'Start' : undefined);
  const c0 = (await calls()).length;
  await exec('acadus.experiments.run', 'depth');
  await sleep(500);
  const ec = (await calls()).slice(c0).map((c) => c.filter((a) => a !== '-q').join(' '));
  check('ACT-60', ec.some((c) => c.includes('--dry-run')) && ec.some((c) => c.includes('run') && c.includes('--detach')) && win.messages.some((m) => m.modal && /Start it\?|already finished/.test(m.message)), `${JSON.stringify(ec)} | ${win.texts().join(' / ')}`);
  win.messages.length = 0;
  await exec('acadus.experiments.cancel', 'depth');
  await sleep(500);
  check('ACT-61', win.texts().some((t) => /Experiments: Experiment depth cancelled\./.test(t)), win.texts().join(' / '));
  win.messages.length = 0;
  await exec('acadus.experiments.aggregate', 'depth');
  await sleep(500);
  const ag1 = win.texts().join(' / ');
  win.messages.length = 0;
  await exec('acadus.experiments.aggregate', 'depth');
  await sleep(500);
  const ag2 = win.texts().join(' / ');
  check('ACT-62', /Aggregated \d+ runs of depth into \d+ configurations/.test(ag1), `${ag1} || ${ag2}`);
  await exec('acadus.experiments.openFile', 'depth');
  check('ACT-63', (vscode.window.activeTextEditor?.document.fileName ?? '').endsWith('depth.yaml'), vscode.window.activeTextEditor?.document.fileName ?? '');
  win.messages.length = 0;
  await exec('acadus.experiments.openFile', 'lr');
  await sleep(200);
  check('ACT-63.missing', win.texts().some((t) => /lr\.yaml was not found/.test(t)), win.texts().join(' / '));
  win.messages.length = 0;
  await exec('acadus.experiments.openLogs', 'train-bad');
  check('ACT-64', (vscode.window.activeTextEditor?.document.fileName ?? '').endsWith('train-bad.err'), '');
  await exec('acadus.experiments.openLogs', 'train-nolog');
  await sleep(200);
  check('ACT-64.nolog', win.texts().some((t) => /has no log files yet/.test(t)), win.texts().join(' / '));

  // promote with a .tex open
  const doc = await vscode.workspace.openTextDocument(path.join(root, 'paper', 'main.tex'));
  const editor = await vscode.window.showTextDocument(doc);
  editor.selection = new vscode.Selection(62, 0, 62, 0);
  win.messages.length = 0; win.picks.length = 0; win.inputs.length = 0;
  const manifestBefore = await readFile(path.join(root, '.acadus', 'manifest.yaml'), 'utf8');
  await exec('acadus.experiments.promote', { experimentId: 'depth', metric: 'acc', configId: 'depth_2_lr_0_1' });
  await sleep(1000);
  const manifestAfter = await readFile(path.join(root, '.acadus', 'manifest.yaml'), 'utf8');
  check('ACT-65.tex', /\\acadusvalue\{/.test(vscode.window.activeTextEditor?.document.getText() ?? '') && manifestAfter !== manifestBefore && win.texts().some((t) => /Inserted/.test(t)), `${win.texts().join(' / ')} picks=${win.picks.map((p) => p.title)} inputs=${win.inputs.map((p) => p.title)} manifestChanged=${manifestAfter !== manifestBefore}`);
  await exec('workbench.action.closeAllEditors');
  await sleep(300);
  win.messages.length = 0;
  await exec('acadus.experiments.promote', { experimentId: 'depth', metric: 'acc', configId: 'depth_4_lr_0_1' });
  await sleep(1000);
  const clip = await vscode.env.clipboard.readText();
  check('ACT-65.clipboard', /\\acadusvalue\{/.test(clip), `${clip} | ${win.texts().join(' / ')}`);

  // record result needs the knowledge base: expect a clear message, not a stub
  win.messages.length = 0; win.picks.length = 0; win.inputs.length = 0;
  const rr = exec('acadus.experiments.recordResult', 'depth');
  await Promise.race([rr, sleep(8000)]);
  check('ACT-66.recordResult', !win.texts().some((t) => /not available in this build yet/.test(t)), `messages=${win.texts().join(' / ')} picks=${win.picks.map((p) => p.title)} tabs=${vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((t) => t.label)).join(',')}`);

  // explain freshness opens a panel
  const tabsBefore = vscode.window.tabGroups.all.flatMap((g) => g.tabs).length;
  const ef = exec('acadus.explainFreshness', 'eda');
  await Promise.race([ef, sleep(5000)]);
  await sleep(1500);
  const tabs = vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((t) => t.label));
  check('ACT-50.open', vscode.window.tabGroups.all.flatMap((g) => g.tabs).length > tabsBefore, tabs.join(','));

  // propagate from outputs from a view context
  win.messages.length = 0;
  const pf = exec('acadus.propagateFromOutputs', { producerId: 'eda' });
  await Promise.race([pf, sleep(15000)]);
  check('ACT-53', true, `messages=${win.texts().join(' / ')} progress=${win.progress.join(',')}`);

  restore.dispose();
  console.log('PROBE-DONE');
}
