import * as assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import * as vscode from 'vscode';
import { getExtension, sleep, waitFor } from './util';

/** The part of a viewer's state (`acadus.pdf.sessions`) that these tests read. */
interface SessionState {
  kind: 'editor' | 'preview';
  pdf: string;
  visible: boolean;
  loads: number;
  reloads: number;
  pages: number;
  stale: boolean;
  problems: string[];
  lastState?: { page: number; zoom: number | string; fraction: number };
  reloadReports: { blankFrames: number; scrollTopBefore: number; scrollTopAfter: number }[];
}

const sessions = (): Thenable<SessionState[]> =>
  vscode.commands.executeCommand<SessionState[]>('acadus.pdf.sessions').then((s) => s ?? []);

async function waitForSession(
  what: string,
  predicate: (all: SessionState[]) => boolean,
  timeoutMs = 30_000,
): Promise<SessionState[]> {
  const started = Date.now();
  for (;;) {
    const all = await sessions();
    if (predicate(all)) return all;
    if (Date.now() - started > timeoutMs) {
      throw new Error(`Timed out waiting for ${what}: ${JSON.stringify(all)}`);
    }
    await sleep(100);
  }
}

/**
 * The PDF viewer inside the real extension: C3's services behind it (root document, compile state in
 * `.acadus/latex-state.json`, SyncTeX), the shell's `acadus.compile`, and the shell's command routing. The iris example's
 * paper is compiled before the window opens.
 */
describe('the PDF viewer in the Acadus extension', () => {
  let root: vscode.Uri;
  let paper: vscode.Uri;

  before(async () => {
    const extension = getExtension();
    await waitFor(() => extension.isActive, 30_000);
    await extension.exports.shell.workspaces.ready;
    root = vscode.workspace.workspaceFolders![0]!.uri;
    paper = vscode.Uri.joinPath(root, 'paper');
  });

  after(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  it('declares its commands and the custom editor in package.json, and routes the shell commands to the viewer', async () => {
    const pkg = getExtension().packageJSON as {
      contributes: {
        customEditors: { viewType: string; priority: string }[];
        commands: { command: string }[];
      };
    };
    assert.deepEqual(
      pkg.contributes.customEditors
        .filter((e) => e.viewType === 'acadus.pdfViewer')
        .map((e) => [e.viewType, e.priority]),
      [['acadus.pdfViewer', 'option']],
    );
    const declared = pkg.contributes.commands.map((c) => c.command);
    for (const id of [
      'acadus.compile',
      'acadus.openPdfPreview',
      'acadus.syncTexForward',
      'acadus.pdf.open',
    ])
      assert.ok(declared.includes(id), id);
  });

  it('opens the compiled PDF in the viewer, which says the PDF is out of date until the first compile records its state', async () => {
    await vscode.commands.executeCommand('acadus.pdf.open', vscode.Uri.joinPath(paper, 'main.pdf'));
    const [editor] = await waitForSession('the viewer to load', (all) =>
      all.some((s) => s.kind === 'editor' && s.pages === 3),
    );
    assert.ok(editor);
    assert.deepEqual(editor.problems, []);
    // No .acadus/latex-state.json yet: the inputs hash does not match, as the plugin's banner would say.
    assert.equal(editor.stale, true);
  });

  it('compile (the shell command) records the state, so the banner goes, and the viewer reloads the new PDF', async function () {
    this.timeout(90_000);
    const before = (await sessions()).find((s) => s.kind === 'editor');
    assert.ok(before);
    await vscode.commands.executeCommand('acadus.compile', vscode.Uri.joinPath(paper, 'main.pdf'));
    await waitForSession(
      'the banner to clear',
      (all) => all.some((s) => s.kind === 'editor' && !s.stale),
      60_000,
    );
    const state = JSON.parse(
      await readFile(vscode.Uri.joinPath(root, '.acadus', 'latex-state.json').fsPath, 'utf8'),
    ) as { compile_inputs_hash: string };
    assert.match(state.compile_inputs_hash, /^sha256:[0-9a-f]{64}$/);
  });

  it('shows the PDF out of date after a source is saved, and current again after a compile', async function () {
    this.timeout(90_000);
    const main = vscode.Uri.joinPath(paper, 'main.tex');
    const doc = await vscode.workspace.openTextDocument(main);
    await vscode.window.showTextDocument(doc, vscode.ViewColumn.Two);
    const edit = new vscode.WorkspaceEdit();
    edit.insert(main, new vscode.Position(doc.lineCount, 0), '\n% a change after the compile\n');
    await vscode.workspace.applyEdit(edit);
    await doc.save();
    await waitForSession('the PDF to be out of date', (all) =>
      all.some((s) => s.kind === 'editor' && s.stale),
    );
    const before = (await sessions()).find((s) => s.kind === 'editor');
    const reloads = before?.reloads ?? 0;
    const reports = before?.reloadReports.length ?? 0;
    // A visible change, so latexmk writes a new PDF.
    const text = await readFile(main.fsPath, 'utf8');
    await writeFile(
      main.fsPath,
      text.replace('\\end{document}', `Reload ${Date.now()}.\n\\end{document}`),
    );
    await vscode.commands.executeCommand('acadus.compile', main);
    await waitForSession(
      'the viewer to reload and be current',
      // The report of the reload comes after the reload is counted, so wait for both.
      (all) =>
        all.some(
          (s) =>
            s.kind === 'editor' &&
            !s.stale &&
            s.reloads > reloads &&
            s.reloadReports.length > reports,
        ),
      60_000,
    );
    const report = (await sessions()).find((s) => s.kind === 'editor')?.reloadReports.at(-1);
    assert.ok(report);
    assert.equal(report.blankFrames, 0);
  });

  it('opens the preview beside the editor, and forward SyncTeX moves it to the page of the caret line', async () => {
    const main = vscode.Uri.joinPath(paper, 'main.tex');
    const doc = await vscode.workspace.openTextDocument(main);
    const editor = await vscode.window.showTextDocument(doc, vscode.ViewColumn.One);
    const position = new vscode.Position(149, 0);
    editor.selection = new vscode.Selection(position, position);
    await vscode.commands.executeCommand('acadus.openPdfPreview');
    await waitForSession('the preview to load', (all) =>
      all.some((s) => s.kind === 'preview' && s.pages > 0),
    );
    await vscode.commands.executeCommand('acadus.syncTexForward');
    await waitForSession('the preview to show page 2', (all) =>
      all.some((s) => s.kind === 'preview' && s.lastState?.page === 2),
    );
    const preview = (await sessions()).find((s) => s.kind === 'preview');
    assert.deepEqual(preview?.problems, []);
  });

  it('opens the PDF itself when a command is given its path, as the compile notification does', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand(
      'acadus.openPdfPreview',
      vscode.Uri.joinPath(paper, 'main.pdf').fsPath,
    );
    await waitForSession('the viewer', (all) =>
      all.some((s) => s.kind === 'editor' && s.pages > 0),
    );
  });
});
