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
  const calls = async (): Promise<string[][]> =>
    (await readFile(path.join(fakeDir, 'calls.log'), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const win = new Win();
  const restore = shell.platform.window.substitute(win);
  const exec = (id: string, ...a: unknown[]) => vscode.commands.executeCommand(id, ...a);
  win.answer = (r) => (r.buttons.find((b) => b.title === 'Start') ? 'Start' : undefined);
  // ACT-60: the target pick is a real quick pick (two valid targets): accept the second one.
  const c0 = (await calls()).length;
  const listings = async () => (await calls()).filter((c) => c.includes('targets') && c.includes('list')).length;
  const l0 = await listings();
  const running = exec('acadus.experiments.run', 'depth');
  await until(async () => (await listings()) > l0, 10000);
  await sleep(2000);
  await vscode.commands.executeCommand('workbench.action.quickOpenSelectNext');
  await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
  await Promise.race([running, sleep(15000)]);
  const ec = (await calls()).slice(c0).map((c) => c.filter((a) => a !== '-q').join(' '));
  check('ACT-60', ec.some((c) => c.includes('experiment run depth') && c.includes('--dry-run')) && ec.some((c) => c.includes('run') && c.includes('--detach') && c.includes('--target box')) && win.messages.some((m) => m.modal && m.message.includes('Start it?')), `${JSON.stringify(ec)} | ${win.texts().join(' / ')}`);
  // ACT-58 on a cancelled run
  const { execFile } = await import('node:child_process');
  await new Promise((res) => execFile(path.join(fakeDir, 'acadus-exp'), ['--project', root, 'run', 'summary', '--detach'], () => res(undefined)));
  const live = (await readdir(path.join(root, '.acadus', 'runs'))).filter((n) => n.startsWith('summary-') && n.endsWith('.json')).pop()!.replace(/\.json$/, '');
  await exec('acadus.cancelRun', live);
  await sleep(800);
  win.messages.length = 0;
  await exec('acadus.exportRun', live);
  await sleep(800);
  const exportsDir = await readdir(path.join(root, '.acadus', 'exports')).catch(() => [] as string[]);
  check('ACT-58', win.texts().some((t) => t.startsWith('Run exported for acadus-kb')) && exportsDir.length > 0, `${win.texts().join(' / ')} files=${exportsDir.join(',')}`);
  restore.dispose();
}
