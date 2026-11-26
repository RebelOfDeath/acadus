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

const FAKE_EDA = `import json, os
os.makedirs("results", exist_ok=True)
with open("results/eda_summary.json", "w") as f:
    json.dump({"n_samples": 150, "count_setosa": 50, "count_versicolor": 50, "count_virginica": 50,
               "petal_length_mean": 3.758, "petal_length_std": 1.765, "sepal_width_mean": 3.057,
               "sepal_width_std": 0.436, "petal_corr": 0.963}, f)
`;
const FAKE_TRAIN = `import json, os
os.makedirs("results", exist_ok=True)
with open("results/metrics.json", "w") as f:
    json.dump({"accuracy": 0.9333, "f1_macro": 0.9331, "precision_macro": 0.9402, "recall_macro": 0.9333,
               "best_hidden_size": 16, "best_learning_rate": 0.01, "best_alpha": 0.001, "n_train": 105,
               "n_test": 45, "n_features": 4, "n_classes": 3, "n_configs_searched": 27, "max_epochs": 200}, f)
`;
export async function run(): Promise<void> {
  const { writeFile } = await import('node:fs/promises');
  const ext = vscode.extensions.getExtension('JetBrains-Research.acadus')!;
  await ext.activate();
  const shell = (ext.exports as any).shell;
  await shell.workspaces.ready;
  const ws = shell.workspaces.list()[0];
  const root: string = ws.root;
  await writeFile(path.join(root, 'scripts', 'eda.py'), FAKE_EDA);
  await writeFile(path.join(root, 'scripts', 'train.py'), FAKE_TRAIN);
  await ws.platform.settings.update('acadus.runner.kind', 'built-in', 'workspace');
  const win = new Win();
  const restore = shell.platform.window.substitute(win);
  const exec = (id: string, ...a: unknown[]) => vscode.commands.executeCommand(id, ...a);
  await Promise.race([exec('acadus.regenerateAllStale'), sleep(40000)]);
  await sleep(1000);
  const runs = (await readdir(path.join(root, '.acadus', 'runs'))).filter((n) => n.endsWith('.json') && !n.endsWith('.summary.json') && n.startsWith('eda'));
  const id = runs[0]?.replace(/\.json$/, '') ?? 'none';
  win.messages.length = 0;
  await exec('acadus.exportRun', id);
  await sleep(800);
  const exportsDir = await readdir(path.join(root, '.acadus', 'exports')).catch(() => [] as string[]);
  check('ACT-58', win.texts().some((t) => t.startsWith('Run exported for acadus-kb')) && exportsDir.length > 0, `run=${id} ${win.texts().join(' / ')} files=${exportsDir.join(',')}`);
  if (exportsDir[0]) {
    const text = await readFile(path.join(root, '.acadus', 'exports', exportsDir[0]), 'utf8');
    check('ACT-58.schema', /"schema"\s*:\s*"acadus-run\/[12]"|acadus-run\/[12]/.test(text), text.slice(0, 120));
  }
  restore.dispose();
}
