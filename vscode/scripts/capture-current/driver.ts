// The dev extension of scripts/capture-current/run.mjs. It runs inside VS Code next to the real Acadus extension,
// performs the scenario of the session named in ACADUS_SESSION, and asks the Playwright side (run.mjs) for a
// screenshot or a UI action by writing a line to events.jsonl and waiting for ack-<n>.
// Tooling only: nothing in the product loads this file.
import * as vscode from 'vscode';
import { appendFileSync, existsSync } from 'node:fs';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import inspector from 'node:inspector';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { scanBindings } from '../../packages/extension/src/editor/scan';
import { registerForms } from '../../packages/extension/src/forms/registerForms';
import { RecordingWindow } from '../../packages/extension/test/suite/util';
import {
  addedFirst,
  feedbackDrafts,
  lineEndings,
  overleafConflicts,
  skills,
} from '../../packages/extension/test/screenshots/samples';

const DIR = process.env['ACADUS_CAPTURE_DIR'] ?? '';
const SESSION = process.env['ACADUS_SESSION'] ?? '';
const ONLY = (process.env['ACADUS_CAPTURE_ONLY'] ?? '').split(',').filter(Boolean);
const IDS = JSON.parse(process.env['ACADUS_CAPTURE_IDS'] ?? '{}') as {
  idea?: string;
  plan?: string;
  record?: string;
};

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
let counter = 0;

async function emit(event: Record<string, unknown>, wait = true): Promise<unknown> {
  const n = ++counter;
  appendFileSync(path.join(DIR, 'events.jsonl'), JSON.stringify({ ...event, n }) + '\n');
  if (!wait) return undefined;
  const ack = path.join(DIR, `ack-${n}`);
  for (let i = 0; i < 6000 && !existsSync(ack); i++) await sleep(50);
  try {
    lastAck = JSON.parse(await readFile(ack, 'utf8'));
  } catch {
    lastAck = null;
  }
  return lastAck;
}
const shot = async (name: string, settle = 1200): Promise<void> => {
  await sleep(settle);
  await emit({ kind: 'shot', name });
};
const ui = (op: string, args: Record<string, unknown> = {}): Promise<unknown> =>
  emit({ kind: 'ui', op, ...args });
const info = (name: string, value: unknown): Promise<unknown> =>
  emit({ kind: 'info', name, value });
const cmd = (id: string, ...args: unknown[]): Thenable<unknown> =>
  vscode.commands.executeCommand(id, ...args);

async function waitFor(condition: () => boolean, timeoutMs: number): Promise<boolean> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) return false;
    await sleep(50);
  }
  return true;
}

interface Step {
  name: string;
  run(): Promise<void>;
}
async function runSteps(steps: Step[]): Promise<void> {
  for (const step of steps) {
    if (ONLY.length > 0 && !ONLY.some((o) => step.name.startsWith(o))) continue;
    try {
      await step.run();
    } catch (error) {
      await emit({ kind: 'error', name: step.name, message: String(error) }, false);
    }
    await cmd('notifications.clearAll');
    await cmd('workbench.action.closeQuickOpen');
  }
}

type Shell = {
  workspaces: { ready: Promise<void>; list(): { root: string }[] };
  platform: {
    window: { substitute(port: unknown): { dispose(): void } };
    prompts: { review(request: unknown): Promise<unknown> };
  };
  context: { extensionUri: vscode.Uri };
  log: vscode.LogOutputChannel;
};

async function getShell(): Promise<Shell> {
  const extension = vscode.extensions.getExtension<{ shell: Shell }>('JetBrains-Research.acadus');
  if (!extension) throw new Error('The Acadus extension is not loaded');
  await extension.activate();
  await extension.exports.shell.workspaces.ready;
  return extension.exports.shell;
}

const root = (): vscode.Uri => {
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
  if (!folder) throw new Error('no folder');
  return folder;
};
const file = (...parts: string[]): vscode.Uri => vscode.Uri.joinPath(root(), ...parts);

async function showAcadusSidebar(): Promise<void> {
  await cmd('workbench.view.extension.acadus');
  await sleep(600);
}

async function tidy(): Promise<void> {
  await cmd('workbench.action.closeAllEditors');
  await cmd('workbench.action.closePanel');
  await cmd('notifications.clearAll');
}

/** The views: one screenshot each, with the other views collapsed. */
function viewSteps(
  prefix: string,
  names = ['Overview', 'Provenance', 'Issues', 'Runs', 'Experiments', 'Zotero'],
): Step[] {
  return names.map((name) => ({
    name: `${prefix}view-${name.toLowerCase()}`,
    async run() {
      await showAcadusSidebar();
      await ui('widen');
      await cmd(`acadus.${name.toLowerCase()}`);
      await ui('view', { name });
      await shot(`${prefix}view-${name.toLowerCase()}`, 600);
    },
  }));
}

// ---------------------------------------------------------------------------------------------------------------

async function iris(): Promise<void> {
  const shell = await getShell();
  const document = await vscode.workspace.openTextDocument(file('paper', 'main.tex'));
  const editor = await vscode.window.showTextDocument(document);
  await sleep(3500);
  await showAcadusSidebar();
  await ui('widen');
  await cmd('acadus.overview');
  await ui('view', { name: 'Overview' });
  await shot('view-overview-initial', 500);

  // Produce everything with the stand-in scripts, then change the EDA script so its results are stale.
  const recording = new RecordingWindow();
  recording.answer = (request) => (request.modal ? request.buttons[0]?.title : undefined);
  const substitution = shell.platform.window.substitute(recording);
  await cmd('acadus.regenerateAllStale');
  await sleep(3000);
  await appendFile(file('scripts', 'eda.py').fsPath, '\n# a change after the run\n');
  await waitFor(
    () => vscode.languages.getDiagnostics(document.uri).some((d) => d.source === 'Acadus'),
    30_000,
  );
  substitution.dispose();
  await sleep(1500);

  const reset = async (): Promise<void> => {
    await cmd('workbench.action.closeAllEditors');
    await cmd('workbench.action.closeSidebar');
    await vscode.window.showTextDocument(document);
    editor.revealRange(new vscode.Range(70, 0, 70, 0), vscode.TextEditorRevealType.AtTop);
  };
  await runSteps([
    ...viewSteps(''),
    {
      name: 'workbench',
      async run() {
        await showAcadusSidebar();
        await cmd('acadus.provenance');
        await ui('view', { name: 'Provenance' });
        await vscode.window.showTextDocument(document);
        editor.revealRange(new vscode.Range(59, 0, 59, 0), vscode.TextEditorRevealType.AtTop);
        await shot('workbench', 1500);
      },
    },
    ...editorSteps(document, editor),
    {
      name: 'palette-acadus',
      async run() {
        await reset();
        await ui('palette', { text: 'Acadus: ' });
        await shot('palette-acadus', 300);
        await ui('press', { keys: ['Escape'] });
      },
    },
    {
      name: 'palette-acadus-view',
      async run() {
        await reset();
        await ui('palette', { text: 'Acadus: Show ' });
        await shot('palette-show-views', 300);
        await ui('press', { keys: ['Escape'] });
      },
    },
    {
      name: 'notify-zotero',
      async run() {
        await reset();
        void cmd('acadus.zotero.testConnection');
        await shot('notify-zotero-connection', 2500);
      },
    },
    {
      name: 'notify-toolchain',
      async run() {
        await reset();
        void cmd('acadus.latex.validateToolchain');
        await shot('notify-validate-toolchain', 4000);
      },
    },
    {
      name: 'notify-detect-exp',
      async run() {
        await reset();
        void cmd('acadus.detectAcadusExp');
        await shot('notify-detect-acadus-exp', 3000);
      },
    },
    {
      name: 'notify-regenerate',
      async run() {
        await vscode.window.showTextDocument(document);
        void cmd('acadus.regenerateAllStale');
        await shot('notify-regenerate-all', 1200);
        await shot('notify-regenerate-all-done', 4000);
      },
    },
    {
      name: 'notify-reindex',
      async run() {
        await reset();
        void cmd('acadus.reindexProject');
        await shot('notify-reindex', 1500);
      },
    },
    {
      name: 'pick-mcp-connect',
      async run() {
        await reset();
        void cmd('acadus.mcp.connectAgents');
        await shot('pick-connect-agents', 2000);
        await ui('press', { keys: ['Escape'] });
      },
    },
    {
      name: 'status-bar-hover',
      async run() {
        await reset();
        await ui('hoverSelector', { selector: '.statusbar-item:has-text("Acadus")', wait: 1800 });
        await shot('status-bar-hover', 200);
      },
    },
    {
      name: 'settings',
      async run() {
        await cmd('workbench.action.openSettings', '@ext:JetBrains-Research.acadus');
        await shot('settings-acadus', 2500);
        await cmd('workbench.action.closeAllEditors');
      },
    },
    {
      name: 'output-log',
      async run() {
        await reset();
        await cmd('acadus.showLog');
        await shot('output-log', 1500);
        await cmd('workbench.action.closePanel');
      },
    },
    {
      name: 'pick-bind-figure',
      async run() {
        await reset();
        const line = document
          .getText()
          .split('\n')
          .findIndex((l) => l.includes('includegraphics'));
        editor.selection = new vscode.Selection(line, 0, line, 0);
        void cmd('acadus.bindFigure');
        await shot('pick-bind-figure', 2000);
        await ui('press', { keys: ['Escape'] });
      },
    },
    {
      name: 'explain-freshness-real',
      async run() {
        await reset();
        const at = document.positionAt(
          document.getText().indexOf('\\acadusvalue{eda_n_samples}') + 8,
        );
        editor.selection = new vscode.Selection(at, at);
        void cmd('acadus.explainFreshness');
        await shot('form-explain-freshness-real', 3000);
        await cmd('workbench.action.closeAllEditors');
      },
    },
    {
      name: 'manifest-problems',
      async run() {
        await reset();
        const manifest = file('.acadus', 'manifest.yaml');
        const original = await readFile(manifest.fsPath, 'utf8');
        await writeFile(
          manifest.fsPath,
          original.replace('script: scripts/train.py', 'script: scripts/missing.py'),
        );
        const doc = await vscode.workspace.openTextDocument(manifest);
        await vscode.window.showTextDocument(doc);
        await waitFor(() => vscode.languages.getDiagnostics(manifest).length > 0, 15000);
        await cmd('workbench.actions.view.problems');
        await shot('manifest-problems', 1500);
        await cmd('workbench.action.closePanel');
        await writeFile(manifest.fsPath, original);
        await sleep(800);
      },
    },
    ...withReset(formSteps(shell), reset),
    ...withReset(reviewSteps(shell), reset),
  ]);
}

function withReset(steps: Step[], reset: () => Promise<void>): Step[] {
  return steps.map((step) => ({
    name: step.name,
    async run() {
      await reset();
      await step.run();
    },
  }));
}

function editorSteps(document: vscode.TextDocument, editor: vscode.TextEditor): Step[] {
  const showFrom = (line: number): void => {
    editor.revealRange(new vscode.Range(line, 0, line, 0), vscode.TextEditorRevealType.AtTop);
  };
  const text = (): string => document.getText();
  return [
    {
      name: 'editor-manuscript',
      async run() {
        await cmd('workbench.action.closeSidebar');
        await vscode.window.showTextDocument(document);
        editor.selection = new vscode.Selection(0, 0, 0, 0);
        showFrom(59);
        await shot('editor-manuscript', 1800);
      },
    },
    {
      name: 'editor-problems',
      async run() {
        await cmd('workbench.actions.view.problems');
        await sleep(600);
        await vscode.window.showTextDocument(document, { preserveFocus: false });
        showFrom(73);
        await shot('editor-problems', 1200);
        await cmd('workbench.action.closePanel');
      },
    },
    {
      name: 'editor-hover-stale',
      async run() {
        const at = document.positionAt(text().indexOf('\\acadusvalue{eda_n_samples}') + 8);
        showFrom(70);
        editor.selection = new vscode.Selection(at, at);
        await cmd('editor.action.showHover');
        await shot('editor-hover-stale', 1200);
        await cmd('workbench.action.focusActiveEditorGroup');
      },
    },
    {
      name: 'editor-hover-fresh',
      async run() {
        const offset = text().indexOf('\\acadusvalue{acc}');
        const at = document.positionAt(offset + 8);
        showFrom(document.positionAt(offset).line - 8);
        editor.selection = new vscode.Selection(at, at);
        await cmd('editor.action.showHover');
        await shot('editor-hover-fresh', 1200);
        await cmd('workbench.action.focusActiveEditorGroup');
      },
    },
    {
      name: 'editor-quick-fix',
      async run() {
        const at = document.positionAt(text().indexOf('\\acadusvalue{eda_n_samples}') + 8);
        showFrom(70);
        editor.selection = new vscode.Selection(at, at);
        await cmd('editor.action.quickFix');
        await shot('editor-quick-fix', 1000);
        await ui('press', { keys: ['Escape'] });
      },
    },
    {
      name: 'editor-script',
      async run() {
        const script = await vscode.workspace.openTextDocument(file('scripts', 'train.py'));
        await vscode.window.showTextDocument(script);
        await shot('editor-producer-script', 2500);
      },
    },
    {
      name: 'editor-manifest',
      async run() {
        const manifest = await vscode.workspace.openTextDocument(file('.acadus', 'manifest.yaml'));
        await vscode.window.showTextDocument(manifest);
        await shot('editor-manifest', 2500);
      },
    },
  ];
}

function formSteps(shell: Shell): Step[] {
  const forms = (): ReturnType<typeof registerForms> =>
    registerForms({ extensionUri: shell.context.extensionUri, subscriptions: [], log: shell.log });
  let service: ReturnType<typeof registerForms> | undefined;
  const open = (): ReturnType<typeof registerForms> => (service ??= forms());
  const close = (): void => open().open[0]?.controller.cancel();
  return [
    {
      name: 'form-initialize',
      async run() {
        const result = open().initialize({
          folderName: 'iris-paper',
          initial: { createExampleProducer: true, initGit: true },
          preview: {
            entries: async (o) => [
              '.acadus/',
              '.acadus/manifest.yaml',
              '.acadus/acadus.conf',
              'data/',
              'scripts/',
              'results/',
              'figures/',
              `${o.manuscriptRoot}/main.tex`,
              `${o.manuscriptRoot}/acadus.sty`,
              ...(o.paperTemplate === 'plain'
                ? []
                : [`${o.manuscriptRoot}/${o.paperTemplate}.cls`]),
              'CLAUDE.md (appended)',
              '.claude/skills/acadus/SKILL.md',
              '.gitignore (appended)',
              ...(o.createExampleProducer ? ['scripts/example.py'] : []),
              ...(o.appendRequirements ? ['requirements.txt (appended)'] : []),
            ],
            exists: async (p) =>
              ['CLAUDE.md', 'scripts', '.gitignore', 'data', 'results', 'figures'].includes(p),
          },
        });
        await shot('form-initialize', 2200);
        close();
        await result;
      },
    },
    {
      name: 'form-register-producer',
      async run() {
        const result = open().registerProducer({
          scriptPath: 'scripts/train.py',
          candidates: [
            { suggestedId: 'fig_loss', kind: 'figure', path: 'figures/loss.png' },
            { suggestedId: 'm', kind: 'value', path: 'results/m.json' },
            { suggestedId: 'confusion', kind: 'figure', path: 'figures/confusion.pdf' },
          ],
        });
        await shot('form-register-producer', 1800);
        close();
        await result;
      },
    },
    {
      name: 'form-declare-artifact',
      async run() {
        const result = open().declareArtifact({
          scriptPath: 'scripts/train.py',
          candidate: { suggestedId: 'm', kind: 'value', path: 'results/m.json' },
        });
        await shot('form-declare-artifact', 1800);
        close();
        await result;
      },
    },
    {
      name: 'form-explain-freshness',
      async run() {
        const result = open().explainFreshness({
          content: {
            producerId: 'train',
            text: 'accuracy: Input changed\nfig_loss: Input changed\n\nInputs hash CHANGED (fingerprint version 2)\n  Recorded: sha256:5f2b9c0e41d7a…\n  Current:  sha256:a81c07be3399d…',
            inputs: [
              { path: 'data/iris.csv', hash: 'sha256:0f3a9d51c2b84…' },
              { path: 'scripts/train.py', hash: 'sha256:c91e7a20b6f53…' },
              { path: 'data/holdout.csv', hash: 'missing…' },
            ],
          },
        });
        await shot('form-explain-freshness', 1800);
        close();
        await result;
      },
    },
    {
      name: 'form-skill-registry',
      async run() {
        const result = open().skillRegistry({
          registry: {
            list: async () => skills,
            install: async () => true,
            uninstall: async () => true,
          },
        });
        await shot('form-skill-registry', 1800);
        close();
        await result;
      },
    },
    {
      name: 'form-record-result',
      async run() {
        const result = open().recordResult({
          experimentId: 'calibration-sweep',
          idea: 'idea-trust-calibration-probe-k3x9q2@2',
          finished: 8,
          planned: 8,
          outcomes: ['supports', 'contradicts', 'mixed', 'inconclusive'],
        });
        await shot('form-record-result', 1800);
        close();
        await result;
      },
    },
    {
      name: 'form-feedback',
      async run() {
        const result = open().feedback({ drafts: feedbackDrafts });
        await shot('form-feedback', 1800);
        close();
        await result;
      },
    },
  ];
}

function reviewSteps(shell: Shell): Step[] {
  const review = (request: unknown): Promise<unknown> => shell.platform.prompts.review(request);
  return [
    {
      name: 'review-side-by-side',
      async run() {
        const result = review(overleafConflicts);
        await sleep(2000);
        await cmd('acadus.review.acceptHunk');
        await shot('review-side-by-side', 1200);
        await cmd('acadus.review.discard');
        await result;
      },
    },
    {
      name: 'review-inline',
      async run() {
        const result = review(overleafConflicts);
        await sleep(2000);
        await cmd('acadus.review.toggleLayout');
        await sleep(300);
        await cmd('acadus.review.nextHunk');
        await cmd('acadus.review.acceptHunk');
        await shot('review-inline', 1200);
        await cmd('acadus.review.discard');
        await result;
      },
    },
    {
      name: 'review-added-file',
      async run() {
        const result = review(addedFirst);
        await shot('review-added-file', 2200);
        await cmd('acadus.review.discard');
        await result;
      },
    },
    {
      name: 'review-line-endings',
      async run() {
        const result = review(lineEndings);
        await shot('review-line-endings', 2200);
        await cmd('acadus.review.discard');
        await result;
      },
    },
  ];
}

// ---------------------------------------------------------------------------------------------------------------

async function empty(): Promise<void> {
  await sleep(2500);
  await runSteps([
    {
      name: 'welcome-sidebar',
      async run() {
        await cmd('workbench.view.extension.acadus');
        await sleep(1500);
        await ui('widen');
        await shot('view-welcome-no-manifest', 1200);
      },
    },
    {
      name: 'welcome-sidebar-explorer',
      async run() {
        await cmd('workbench.view.explorer');
        await shot('explorer-no-manifest', 800);
      },
    },
    {
      name: 'walkthrough',
      async run() {
        await cmd(
          'workbench.action.openWalkthrough',
          'JetBrains-Research.acadus#acadus.getStarted',
        );
        await shot('walkthrough', 2500);
        for (let i = 2; i <= 8; i++) {
          await ui('press', { keys: ['ArrowDown'], delay: 200 });
        }
        await shot('walkthrough-last-step', 1000);
      },
    },
    {
      name: 'palette-acadus',
      async run() {
        await cmd('workbench.action.closeAllEditors');
        await ui('palette', { text: 'Acadus: ' });
        await shot('palette-acadus', 300);
        await ui('press', { keys: ['Escape'] });
      },
    },
    {
      name: 'command-no-project',
      async run() {
        void cmd('acadus.regenerateAllStale');
        await shot('notify-command-without-project', 2500);
      },
    },
    {
      name: 'command-compile-no-project',
      async run() {
        void cmd('acadus.compile');
        await shot('notify-compile-without-project', 2500);
      },
    },
    {
      name: 'form-initialize-real',
      async run() {
        void cmd('acadus.initializeProject');
        await shot('form-initialize', 3500);
      },
    },
    {
      name: 'initialize-result',
      async run() {
        await emit({ kind: 'info', name: 'initialize', value: 'press Initialize' }, false);
        await ui('clickButton', { name: 'Initialize' });
        await sleep(5000);
        await shot('after-initialize', 3000);
      },
    },
  ]);
}

// ---------------------------------------------------------------------------------------------------------------

async function kb(): Promise<void> {
  await getShell();
  await sleep(2500);
  const planFile = file('.acadus', 'plans', `${IDS.plan}.md`);
  await runSteps([
    {
      name: 'kb-tab',
      async run() {
        void cmd('acadus.knowledgeBase.open');
        await sleep(9000);
        await shot('kb-tab', 1500);
      },
    },
    {
      name: 'kb-tab-idea',
      async run() {
        await cmd('acadus.knowledgeBase.open');
        await sleep(6000);
        await shot('kb-tab-after-reopen', 500);
      },
    },
    {
      name: 'trajectory',
      async run() {
        void cmd('acadus.trajectory.showForFile', planFile);
        await shot('trajectory', 6000);
      },
    },
    {
      name: 'plan-draft',
      async run() {
        await vscode.window.showTextDocument(planFile, { preview: false });
        await shot('plan-codelens-draft', 3500);
      },
    },
    {
      name: 'plan-approved',
      async run() {
        const doc = await vscode.workspace.openTextDocument(planFile);
        const edit = new vscode.WorkspaceEdit();
        const at = doc.getText().indexOf('status: draft');
        edit.replace(
          planFile,
          new vscode.Range(doc.positionAt(at), doc.positionAt(at + 'status: draft'.length)),
          'status: approved',
        );
        await vscode.workspace.applyEdit(edit);
        await vscode.window.showTextDocument(doc, { preview: false });
        await shot('plan-codelens-approved', 3500);
        await cmd('workbench.action.files.revert');
      },
    },
    {
      name: 'record',
      async run() {
        await vscode.window.showTextDocument(
          file('.acadus', 'implementations', `${IDS.record}.json`),
          {
            preview: false,
          },
        );
        await shot('record-codelens', 3500);
      },
    },
    ...viewSteps('', ['Overview', 'Provenance', 'Issues', 'Runs', 'Experiments']),
    {
      name: 'pick-plan-from-idea',
      async run() {
        void cmd('acadus.implementation.planFromIdea');
        await shot('pick-plan-from-idea', 4000);
        await ui('press', { keys: ['Escape'] });
      },
    },
    {
      name: 'kb-missing-tool',
      async run() {
        const shell = await getShell();
        const runtime = (
          shell as unknown as Record<symbol, { tabs: { open(w: unknown): Promise<void> } }>
        )[Symbol.for('acadus.kb.runtime')];
        const workspace = shell.workspaces.list()[0];
        const settings = vscode.workspace.getConfiguration('acadus');
        await settings.update(
          'knowledgeBase.executablePath',
          '/nonexistent/bin/acadus-kb',
          vscode.ConfigurationTarget.Workspace,
        );
        try {
          await cmd('workbench.action.closeAllEditors');
          // The Open command asks to copy the install command first (a native dialog); the notification button opens the tab directly.
          void runtime?.tabs.open(workspace);
          await shot('kb-missing-tool', 6000);
        } finally {
          await settings.update(
            'knowledgeBase.executablePath',
            undefined,
            vscode.ConfigurationTarget.Workspace,
          );
        }
      },
    },
  ]);
}

// ---------------------------------------------------------------------------------------------------------------

async function pdf(): Promise<void> {
  await getShell();
  const mainTex = file('paper', 'main.tex');
  const document = await vscode.workspace.openTextDocument(mainTex);
  const editor = await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
  await sleep(3000);
  await cmd('workbench.action.closeSidebar');
  const goto = (line: number): void => {
    const p = new vscode.Position(line - 1, 0);
    editor.selection = new vscode.Selection(p, p);
    editor.revealRange(new vscode.Range(p, p), vscode.TextEditorRevealType.InCenter);
  };
  await runSteps([
    {
      name: 'pdf-preview',
      async run() {
        await cmd('acadus.openPdfPreview');
        await sleep(3500);
        await shot('pdf-preview', 800);
      },
    },
    {
      name: 'pdf-forward',
      async run() {
        await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
        goto(99);
        await cmd('acadus.syncTexForward');
        await sleep(150);
        await shot('pdf-forward-sync', 100);
      },
    },
    {
      name: 'pdf-inverse',
      async run() {
        await sleep(2200);
        goto(1);
        await sleep(800);
        await ui('clickInPdf', { text: 'Provenance-Tracked' });
        await shot('pdf-inverse-sync', 1500);
      },
    },
    {
      name: 'pdf-stale',
      async run() {
        const edit = new vscode.WorkspaceEdit();
        edit.insert(
          document.uri,
          new vscode.Position(document.lineCount, 0),
          '\n% edited after the compile\n',
        );
        await vscode.workspace.applyEdit(edit);
        await document.save();
        await shot('pdf-stale-banner', 1800);
      },
    },
    {
      name: 'pdf-find',
      async run() {
        await cmd('acadus.pdf.find');
        await sleep(400);
        await ui('typeInPdf', { text: 'accuracy' });
        await shot('pdf-find', 1200);
        await ui('press', { keys: ['Escape'] });
      },
    },
    {
      name: 'pdf-compile-error',
      async run() {
        const text = await readFile(mainTex.fsPath, 'utf8');
        await writeFile(
          mainTex.fsPath,
          text.replace('\\documentclass{article}', '\\documentclass{acadus-no-such-class}'),
        );
        await sleep(800);
        void cmd('acadus.compile');
        await shot('pdf-compile-error', 7000);
        await cmd('workbench.actions.view.problems');
        await shot('pdf-compile-error-problems', 800);
        await cmd('workbench.action.closePanel');
        await writeFile(mainTex.fsPath, text);
      },
    },
    {
      name: 'pdf-missing-fonts',
      async run() {
        await cmd('notifications.clearAll');
        await cmd('vscode.openWith', file('paper', 'needs-symbol.pdf'), 'acadus.pdfViewer');
        await shot('pdf-missing-fonts', 3000);
      },
    },
    {
      name: 'pdf-viewer-state',
      async run() {
        void cmd('acadus.pdf.sessions');
        await shot('pdf-viewer-state', 1500);
      },
    },
  ]);
}

// ---------------------------------------------------------------------------------------------------------------

async function demo(): Promise<void> {
  await sleep(3000);
  await runSteps([
    ...viewSteps('demo-', ['Overview', 'Provenance', 'Issues', 'Runs', 'Experiments', 'Zotero']),
    {
      name: 'demo-experiments-detail',
      async run() {
        await showAcadusSidebar();
        await cmd('acadus.experiments');
        await ui('view', { name: 'Experiments' });
        await ui('clickText', { frameTitle: 'Acadus Experiments', text: 'lr-sweep' });
        await shot('demo-experiments-detail', 1200);
        await ui('clickRole', {
          frameTitle: 'Acadus Experiments',
          role: 'tab',
          name: 'Comparison',
        });
        await shot('demo-experiments-compare', 1200);
      },
    },
    {
      name: 'demo-zotero-items',
      async run() {
        await showAcadusSidebar();
        await cmd('acadus.zotero');
        await ui('view', { name: 'Zotero' });
        await ui('clickRole', {
          frameTitle: 'Acadus Zotero',
          role: 'treeitem',
          name: 'Optimizers',
        });
        await sleep(900);
        await shot('demo-zotero-items', 1000);
      },
    },
  ]);
}

// ---------------------------------------------------------------------------------------------------------------
// Performance sessions

async function perfActivate(): Promise<void> {
  const started = performance.now();
  const extension = vscode.extensions.getExtension<{
    activationMs: number;
    hostUptimeMs: number;
    activationPhases: Record<string, number>;
    scanMs(): number | undefined;
    shell: Shell;
  }>('JetBrains-Research.acadus');
  if (!extension) throw new Error('no extension');
  const wasActive = extension.isActive;
  const spawned = Number(process.env['ACADUS_SPAWNED_AT'] ?? 0);
  const wallAtDriver = Date.now() - spawned;
  const api = await extension.activate();
  const activateCallMs = Math.round(performance.now() - started);
  const scanReady = await waitFor(() => api.scanMs() !== undefined, 60_000);
  const sinceActivate = Math.round(performance.now() - started);
  await api.shell.workspaces.ready;
  const readyMs = Math.round(performance.now() - started);
  await info('activation', {
    run: process.env['ACADUS_PERF_RUN'],
    wasActiveBeforeDriver: wasActive,
    activateCallMs,
    activationMs: api.activationMs,
    hostUptimeMsAtActivated: api.hostUptimeMs,
    phases: api.activationPhases,
    scanMs: scanReady ? api.scanMs() : 'not finished',
    scanReadyAfterMs: sinceActivate,
    workspacesReadyAfterMs: readyMs,
    wallMsSinceSpawnAtDriverStart: wallAtDriver,
    rssMB: Math.round(process.memoryUsage().rss / 1048576),
    heapMB: Math.round(process.memoryUsage().heapUsed / 1048576),
  });
}

type Node = {
  id: number;
  callFrame: { functionName: string; url: string; lineNumber: number };
  hitCount?: number;
  children?: number[];
};
interface Profile {
  nodes: Node[];
  samples: number[];
  timeDeltas: number[];
}

function summarize(profile: Profile, label: string): Record<string, unknown> {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map<number, number>();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const isMine = (n: Node): boolean =>
    n.callFrame.url.includes('/acadus-vscode/') && n.callFrame.url.includes('/dist/extension.js');
  const under = new Map<string, number>();
  let underTotal = 0;
  profile.samples.forEach((id, i) => {
    const dt = (profile.timeDeltas[i] ?? 0) / 1000;
    for (let at: number | undefined = id; at !== undefined; at = parent.get(at)) {
      const node = byId.get(at);
      if (node && isMine(node)) {
        const key = `${node.callFrame.functionName || '(anonymous)'} [acadus:${node.callFrame.lineNumber}]`;
        under.set(key, (under.get(key) ?? 0) + dt);
        underTotal += dt;
        break;
      }
    }
  });
  const self = new Map<string, number>();
  let total = 0;
  let acadus = 0;
  let idle = 0;
  profile.samples.forEach((id, i) => {
    const dt = (profile.timeDeltas[i] ?? 0) / 1000;
    const node = byId.get(id);
    if (!node) return;
    const name = node.callFrame.functionName || '(anonymous)';
    if (name === '(idle)') {
      idle += dt;
      return;
    }
    total += dt;
    const url = node.callFrame.url;
    const mine = url.includes('/acadus-vscode/') && url.includes('/dist/extension.js');
    if (mine) acadus += dt;
    const where = mine
      ? 'acadus'
      : url.replace(/^.*\/(extensions|app\/out)\//, '$1/').slice(0, 60) || name;
    const key = `${name} [${where}:${node.callFrame.lineNumber}]`;
    self.set(key, (self.get(key) ?? 0) + dt);
  });
  const top = [...self.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([k, v]) => `${Math.round(v * 10) / 10} ms ${k}`);
  return {
    label,
    busyMs: Math.round(total),
    idleMs: Math.round(idle),
    acadusSelfMs: Math.round(acadus * 10) / 10,
    acadusInclusiveMs: Math.round(underTotal),
    underAcadusFunctions: [...under.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([k, v]) => `${Math.round(v * 10) / 10} ms ${k}`),
    top: top.slice(0, 6),
  };
}

async function perfTyping(): Promise<void> {
  const shell = await getShell();
  const document = await vscode.workspace.openTextDocument(file('paper', 'main.tex'));
  const editor = await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
  await info('document', {
    lines: document.lineCount,
    bindings: (document.getText().match(/\\acadusvalue\{/g) ?? []).length,
  });
  await sleep(4000);
  const recording = new RecordingWindow();
  recording.answer = (request) => (request.modal ? request.buttons[0]?.title : undefined);
  const substitution = shell.platform.window.substitute(recording);
  await cmd('acadus.regenerateAllStale');
  await sleep(3000);
  await appendFile(file('scripts', 'eda.py').fsPath, '\n# a change after the run\n');
  await waitFor(
    () => vscode.languages.getDiagnostics(document.uri).some((d) => d.source === 'Acadus'),
    30_000,
  );
  substitution.dispose();
  await sleep(3000);
  await info('diagnostics', vscode.languages.getDiagnostics(document.uri).length);

  // The scan of the whole document, which every provider shares once per version.
  const text = document.getText();
  scanBindings(text);
  const t0 = performance.now();
  const runs = 50;
  for (let i = 0; i < runs; i++) scanBindings(text);
  await info(
    'scanBindings ms per call (2000 lines)',
    Math.round(((performance.now() - t0) / runs) * 100) / 100,
  );

  const session = new inspector.Session();
  session.connect();
  const post = <T>(method: string, params?: object): Promise<T> =>
    new Promise((resolve, reject) =>
      session.post(method, params ?? {}, (error, result) =>
        error ? reject(error) : resolve(result as T),
      ),
    );
  await post('Profiler.enable');
  await post('Profiler.setSamplingInterval', { interval: 250 });

  const middle = Math.floor(document.lineCount / 2);
  const words =
    'the classifier reaches an accuracy that stays stable across seeds and splits '.split(' ');
  const measure = async (label: string, work: () => Promise<void>): Promise<void> => {
    await sleep(1500);
    const histogram = monitorEventLoopDelay({ resolution: 2 });
    histogram.enable();
    const cpu0 = process.cpuUsage();
    const wall0 = performance.now();
    await post('Profiler.start');
    await work();
    const wall = performance.now() - wall0;
    const { profile } = await post<{ profile: Profile }>('Profiler.stop');
    histogram.disable();
    const cpu = process.cpuUsage(cpu0);
    await info(label, {
      wallMs: Math.round(wall),
      cpuUserMs: Math.round(cpu.user / 1000),
      cpuSystemMs: Math.round(cpu.system / 1000),
      cpuPercentOfWall: Math.round(((cpu.user + cpu.system) / 1000 / wall) * 1000) / 10,
      lagMsP50: Math.round(histogram.percentile(50) / 1e4) / 100,
      lagMsP99: Math.round(histogram.percentile(99) / 1e4) / 100,
      lagMsMax: Math.round(histogram.max / 1e4) / 100,
      profile: summarize(profile, label),
    });
  };

  const typeFrom = async (
    count: number,
    interval: number,
    pauseEvery = 0,
    pause = 0,
  ): Promise<void> => {
    let line = middle;
    editor.selection = new vscode.Selection(line, 0, line, 0);
    editor.revealRange(new vscode.Range(line, 0, line, 0), vscode.TextEditorRevealType.InCenter);
    for (let i = 0; i < count; i++) {
      await cmd('type', {
        text: i % 70 === 69 ? '\n' : (words[i % words.length] ?? 'x').charAt(0),
      });
      await sleep(interval);
      if (pauseEvery && i % pauseEvery === pauseEvery - 1) await sleep(pause);
    }
  };

  await measure('idle 15 s (baseline)', () => sleep(15_000));
  await measure('typing 400 keystrokes at 40 ms (about 150 wpm), no PDF', () => typeFrom(400, 40));
  await measure('typing 400 keystrokes at 120 ms (about 50 wpm), no PDF', () => typeFrom(400, 120));

  // With the PDF preview visible and following the caret.
  await cmd('acadus.openPdfPreview');
  await sleep(4000);
  await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
  await measure(
    'typing 400 keystrokes at 120 ms with PDF preview following the caret (pauses of 400 ms every 10 keys)',
    () => typeFrom(400, 120, 10, 400),
  );
  await measure(
    'moving the caret 300 lines down, 30 ms per line, with PDF preview following the caret',
    async () => {
      for (let i = 0; i < 300; i++) {
        const position = new vscode.Position(100 + i, 0);
        editor.selection = new vscode.Selection(position, position);
        await sleep(30);
      }
    },
  );
  session.disconnect();
}

async function perfLatency(): Promise<void> {
  const shell = await getShell();
  const document = await vscode.workspace.openTextDocument(file('paper', 'main.tex'));
  await vscode.window.showTextDocument(document);
  await sleep(3500);
  await showAcadusSidebar();
  await ui('widen');
  await cmd('acadus.overview');
  await ui('view', { name: 'Overview' });
  const recording = new RecordingWindow();
  recording.answer = (request) => (request.modal ? request.buttons[0]?.title : undefined);
  const substitution = shell.platform.window.substitute(recording);
  await cmd('acadus.regenerateAllStale');
  await sleep(3000);
  substitution.dispose();
  const statusText = (): string => {
    const extension = vscode.extensions.getExtension<{ statusBar(): { text: string } }>(
      'JetBrains-Research.acadus',
    );
    return extension?.exports.statusBar().text ?? '';
  };
  const eda = file('scripts', 'eda.py');
  for (const mode of [
    'saved in the editor',
    'written by another program',
    'saved in the editor',
    'written by another program',
  ]) {
    const before = statusText();
    const marks: Record<string, number | null> = {};
    const diagnosticsBefore = vscode.languages.getDiagnostics(document.uri).length;
    const listener = vscode.languages.onDidChangeDiagnostics(() => {
      if (
        marks['diagnostics'] === undefined &&
        vscode.languages.getDiagnostics(document.uri).length !== diagnosticsBefore
      )
        marks['diagnostics'] = Date.now() - t0;
    });
    const poll = setInterval(() => {
      if (marks['statusBar'] === undefined && statusText() !== before)
        marks['statusBar'] = Date.now() - t0;
    }, 5);
    const t0 = Date.now() + 5;
    // Playwright side: the Overview shows that artifacts are out of date.
    const overview = ui('waitText', {
      frameTitle: 'Acadus Overview',
      text: 'artifacts out of date',
      t0,
      timeout: 20000,
    });
    if (mode === 'saved in the editor') {
      const doc = await vscode.workspace.openTextDocument(eda);
      const edit = new vscode.WorkspaceEdit();
      edit.insert(eda, new vscode.Position(doc.lineCount, 0), '# change\n');
      await vscode.workspace.applyEdit(edit);
      await doc.save();
    } else {
      await appendFile(eda.fsPath, '# change\n');
    }
    marks['writeReturned'] = Date.now() - t0;
    await overview;
    const result = await readAck();
    marks['overviewText'] = typeof result === 'number' ? result : null;
    for (
      let i = 0;
      i < 100 && (marks['statusBar'] === undefined || marks['diagnostics'] === undefined);
      i++
    )
      await sleep(50);
    clearInterval(poll);
    listener.dispose();
    await info(`stale after eda.py ${mode}`, marks);
    // Back to fresh, then pause.
    const rec = new RecordingWindow();
    rec.answer = (request) => (request.modal ? request.buttons[0]?.title : undefined);
    const sub = shell.platform.window.substitute(rec);
    const t1 = Date.now();
    const gone = ui('waitText', {
      frameTitle: 'Acadus Overview',
      text: 'artifacts out of date',
      absent: true,
      t0: t1,
      timeout: 30000,
    });
    await cmd('acadus.regenerateAllStale');
    await gone;
    const back = await readAck();
    sub.dispose();
    await info(
      `regenerate all stale until the Overview shows fresh (includes running the scripts) (${mode})`,
      { overviewMs: back, commandReturnedMs: Date.now() - t1 },
    );
    await sleep(2000);
  }
}

let lastAck: unknown = null;
async function readAck(): Promise<unknown> {
  return lastAck;
}

async function perfMemory(): Promise<void> {
  const shell = await getShell();
  const document = await vscode.workspace.openTextDocument(file('paper', 'main.tex'));
  await vscode.window.showTextDocument(document);
  await sleep(4000);
  const mem = async (label: string, wait = 2500): Promise<void> => {
    await sleep(wait);
    await emit({ kind: 'ui', op: 'mem', label });
  };
  const forms = registerForms({
    extensionUri: shell.context.extensionUri,
    subscriptions: [],
    log: shell.log,
  });
  await mem('baseline: editor with main.tex, sidebar closed', 1000);
  await showAcadusSidebar();
  for (const name of ['Overview', 'Runs', 'Experiments', 'Zotero']) {
    await cmd(`acadus.${name.toLowerCase()}`);
    await ui('view', { name });
    await mem(`sidebar view ${name} open`);
  }
  await cmd('workbench.action.closeSidebar');
  const result = forms.initialize({
    folderName: 'iris-paper',
    initial: {},
    preview: { entries: async () => ['.acadus/'], exists: async () => false },
  });
  await mem('form: Initialize Research Project');
  forms.open[0]?.controller.cancel();
  await result;
  await mem('after the form closed', 1500);
  const review = shell.platform.prompts.review(overleafConflicts);
  await mem('review editor with 4 files');
  await cmd('acadus.review.discard');
  await review;
  await mem('after the review editor closed', 1500);
  await cmd('acadus.openPdfPreview');
  await mem('PDF preview of the 3 page iris paper', 4000);
  await cmd('workbench.action.closeAllEditors');
  await mem('after the PDF preview closed', 2000);
  void cmd('acadus.knowledgeBase.open');
  await mem('knowledge base tab (acadus-kb web page)', 12_000);
  void cmd('acadus.trajectory.showForFile', file('.acadus', 'plans', `${IDS.plan}.md`));
  await mem('trajectory panel next to the knowledge base tab', 6000);
  await cmd('workbench.action.closeAllEditors');
  await mem('after every tab closed', 3000);
}

export async function activate(): Promise<void> {
  if (!DIR) return;
  try {
    await sleep(1000);
    if (SESSION === 'iris') await iris();
    else if (SESSION === 'empty') await empty();
    else if (SESSION === 'kb') await kb();
    else if (SESSION === 'pdf') await pdf();
    else if (SESSION === 'demo') await demo();
    else if (SESSION === 'perf-activate' || SESSION === 'perf-empty') await perfActivate();
    else if (SESSION === 'perf-typing') await perfTyping();
    else if (SESSION === 'perf-latency') await perfLatency();
    else if (SESSION === 'perf-memory') await perfMemory();
  } catch (error) {
    await emit({ kind: 'error', name: 'session', message: String(error) }, false);
  }
  await emit({ kind: 'done' }, false);
}
