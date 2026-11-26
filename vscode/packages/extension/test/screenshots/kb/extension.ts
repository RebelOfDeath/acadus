// Dev extension for the screenshot harness of the knowledge base tab, the trajectory panel and the banners
// (run.mjs). It drives the real Acadus extension in a project the harness prepared: it opens each surface, tells
// the harness when to take a picture, waits for the answer, and closes the editors.
import * as vscode from 'vscode';
import { appendFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const dir = process.env['ACADUS_SHOT_DIR'] ?? '';
const only = (process.env['ACADUS_SHOT_ONLY'] ?? '').split(',').filter(Boolean);
const ids = JSON.parse(process.env['ACADUS_SHOT_IDS'] ?? '{}') as {
  idea: string;
  plan: string;
  record: string;
};

function emit(event: Record<string, unknown>): void {
  if (dir) appendFileSync(path.join(dir, 'events.jsonl'), JSON.stringify(event) + '\n');
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Ask the harness for a picture of the window and wait until it has taken it. */
async function shot(name: string, settle = 1500): Promise<void> {
  await sleep(settle);
  emit({ kind: 'shot', name });
  const ack = path.join(dir, `ack-${name}`);
  for (let i = 0; i < 200 && !existsSync(ack); i++) await sleep(100);
}

interface Runtime {
  tabs: {
    current(): { tabState: { phase: string } } | undefined;
    open(workspace: unknown, route?: string): Promise<void>;
  };
  trajectories: { openCount(): number };
}

async function waitFor(condition: () => boolean, timeoutMs: number): Promise<void> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out after ${timeoutMs} ms`);
    await sleep(100);
  }
}

interface Shot {
  name: string;
  run(): Promise<void>;
}

export async function activate(): Promise<void> {
  if (!dir) return;
  const acadus = vscode.extensions.getExtension<{
    shell: {
      workspaces: { ready: Promise<void>; list(): { root: string }[] };
    };
  }>('JetBrains-Research.acadus');
  if (!acadus) {
    emit({ kind: 'error', name: 'setup', message: 'The Acadus extension is not loaded.' });
    emit({ kind: 'done' });
    return;
  }
  await acadus.activate();
  const shell = acadus.exports.shell;
  await shell.workspaces.ready;
  const root = shell.workspaces.list()[0]?.root ?? '';
  const workspace = shell.workspaces.list()[0];
  const runtime = (): Runtime =>
    (shell as unknown as Record<symbol, Runtime>)[Symbol.for('acadus.kb.runtime')] as Runtime;
  const file = (...parts: string[]) => vscode.Uri.file(path.join(root, ...parts));
  const planFile = file('.acadus', 'plans', `${ids.plan}.md`);
  const settings = vscode.workspace.getConfiguration('acadus');

  const shots: Shot[] = [
    {
      name: 'kb-tab',
      async run() {
        await vscode.commands.executeCommand('acadus.knowledgeBase.open');
        await waitFor(() => runtime()?.tabs.current()?.tabState.phase === 'ready', 120_000);
        await shot('kb-tab', 6000);
      },
    },
    {
      name: 'kb-tab-idea',
      async run() {
        await vscode.commands.executeCommand('acadus.knowledgeBase.open');
        await waitFor(() => runtime()?.tabs.current()?.tabState.phase === 'ready', 120_000);
        await runtime().tabs.open(workspace, `x/ideation/idea/${ids.idea}`);
        await shot('kb-tab-idea', 6000);
      },
    },
    {
      name: 'kb-tab-missing-tool',
      async run() {
        await settings.update(
          'knowledgeBase.executablePath',
          '/nonexistent/bin/acadus-kb',
          vscode.ConfigurationTarget.Workspace,
        );
        try {
          // The Open command asks to copy the install command first, so the tab is opened the way a
          // notification's Open Knowledge Base button opens it.
          await runtime().tabs.open(workspace);
          await waitFor(() => runtime()?.tabs.current()?.tabState.phase === 'failed', 30_000);
          await shot('kb-tab-missing-tool', 2500);
        } finally {
          await settings.update(
            'knowledgeBase.executablePath',
            undefined,
            vscode.ConfigurationTarget.Workspace,
          );
        }
      },
    },
    {
      name: 'trajectory',
      async run() {
        await vscode.commands.executeCommand('acadus.trajectory.showForFile', planFile);
        await waitFor(() => (runtime()?.trajectories.openCount() ?? 0) > 0, 30_000);
        await shot('trajectory', 3500);
      },
    },
    {
      name: 'plan-banner-draft',
      async run() {
        await vscode.window.showTextDocument(planFile, { preview: false });
        await shot('plan-banner-draft', 3500);
      },
    },
    {
      name: 'plan-banner-approved',
      async run() {
        const doc = await vscode.workspace.openTextDocument(planFile);
        const edit = new vscode.WorkspaceEdit();
        const text = doc.getText();
        const at = text.indexOf('status: draft');
        edit.replace(
          planFile,
          new vscode.Range(doc.positionAt(at), doc.positionAt(at + 'status: draft'.length)),
          'status: approved',
        );
        await vscode.workspace.applyEdit(edit);
        await vscode.window.showTextDocument(doc, { preview: false });
        await shot('plan-banner-approved', 3500);
        await vscode.commands.executeCommand('workbench.action.files.revert');
      },
    },
    {
      name: 'record-banner',
      async run() {
        await vscode.window.showTextDocument(
          file('.acadus', 'implementations', `${ids.record}.json`),
          {
            preview: false,
          },
        );
        await shot('record-banner', 3500);
      },
    },
  ];

  await sleep(2500);
  await vscode.commands.executeCommand('workbench.action.closeSidebar');
  await vscode.commands.executeCommand('workbench.action.closePanel');
  for (const item of shots) {
    if (only.length > 0 && !only.includes(item.name)) continue;
    try {
      await item.run();
    } catch (error) {
      const state = JSON.stringify(runtime()?.tabs.current()?.tabState ?? null);
      emit({ kind: 'error', name: item.name, message: `${String(error)} (tab state ${state})` });
    }
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(500);
  }
  emit({ kind: 'done' });
}
