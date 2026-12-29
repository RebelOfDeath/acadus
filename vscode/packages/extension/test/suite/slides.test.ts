import * as assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, readFile, rename, stat, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import { getExtension, RecordingWindow, sleep, waitFor } from './util';

/** The part of an editor's state (`acadus.slides.sessions`) that these tests read. */
interface SessionState {
  kind: 'panel' | 'custom';
  uri: string;
  slide: number;
  ready: number;
  sent: {
    name: string;
    payload: { source?: string; version?: number; editable?: boolean; dialog?: string };
  }[];
  problems: string[];
}
type Kind = SessionState['kind'];

const EDITOR = 'acadus.slideEditor';
const DECK = `\\documentclass[aspectratio=169]{beamer}
\\title{A talk}
\\begin{document}
\\begin{frame}{First}
  One
\\end{frame}
\\begin{frame}{Second}
  Two
\\end{frame}
\\end{document}
`;

async function sessionOf(
  uri: vscode.Uri,
  kind: Kind,
  predicate: (s: SessionState) => boolean = () => true,
): Promise<SessionState> {
  const started = Date.now();
  for (;;) {
    const all =
      (await vscode.commands.executeCommand<SessionState[]>('acadus.slides.sessions')) ?? [];
    const found = all.find((s) => s.uri === uri.toString() && s.kind === kind);
    if (found && predicate(found)) return found;
    if (Date.now() - started > 45_000)
      throw new Error(`Timed out waiting for the editor: ${JSON.stringify(all).slice(0, 3000)}`);
    await sleep(100);
  }
}

/** The page runs (it says `ready` only then) and has been given the document. */
const opened = (s: SessionState): boolean => s.ready > 0 && s.sent.some((m) => m.name === 'open');
const lastVersion = (s: SessionState): number =>
  s.sent.filter((m) => m.name === 'open' || m.name === 'document').at(-1)!.payload.version!;

let requestId = 1_000_000;

describe('the slide editor', () => {
  let window: RecordingWindow;
  let restore: { dispose(): void };

  const at = (name: string): vscode.Uri =>
    vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0]!.uri, name);
  const file = async (name: string, text = DECK): Promise<vscode.Uri> => {
    await writeFile(at(name).fsPath, text);
    return at(name);
  };
  const send = (uri: vscode.Uri, kind: Kind, message: unknown) =>
    vscode.commands.executeCommand('acadus.slides.receive', uri.toString(), kind, message);
  const request = (uri: vscode.Uri, kind: Kind, method: string, params: unknown) =>
    send(uri, kind, { type: 'request', id: requestId++, method, params });
  const change = async (
    uri: vscode.Uri,
    kind: Kind,
    edits: [find: string, text: string][],
    baseVersion?: number,
  ): Promise<void> => {
    const source = (await vscode.workspace.openTextDocument(uri))
      .getText()
      .replaceAll('\r\n', '\n');
    await request(uri, kind, 'applyChanges', {
      baseVersion: baseVersion ?? lastVersion(await sessionOf(uri, kind, opened)),
      changes: edits.map(([find, text]) => {
        const from = source.indexOf(find);
        assert.ok(from >= 0, `${find} is in the document`);
        return { range: { from, to: from + find.length }, text };
      }),
      label: 'Test',
    });
  };
  const textOf = (uri: vscode.Uri): string =>
    vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString())!.getText();
  const has = (uri: vscode.Uri, word: string) => waitFor(() => textOf(uri).includes(word), 10_000);
  const openCustom = async (uri: vscode.Uri): Promise<SessionState> => {
    await vscode.commands.executeCommand('vscode.openWith', uri, EDITOR);
    return await sessionOf(uri, 'custom', opened);
  };
  const closeAll = () => vscode.commands.executeCommand('workbench.action.closeAllEditors');
  /** The next file dialog gets this answer. Also keeps the browser closed, and returns what it was to open. */
  const answer = (path_?: string | null) =>
    vscode.commands.executeCommand<string[]>('acadus.slides.answer', path_);
  const exists = async (name: string): Promise<boolean> =>
    await stat(at(name).fsPath).then(
      () => true,
      () => false,
    );
  const appears = async (name: string, timeoutMs = 60_000): Promise<void> => {
    const started = Date.now();
    while (!(await exists(name))) {
      assert.ok(
        Date.now() - started < timeoutMs,
        `${name} was written: ${window.texts().join('; ')}`,
      );
      await sleep(100);
    }
  };

  before(async () => {
    const extension = getExtension();
    await waitFor(() => extension.isActive, 30_000);
    const { shell } = extension.exports;
    await shell.workspaces.ready;
    window = new RecordingWindow();
    restore = shell.platform.window.substitute(window);
    await answer();
  });
  after(async () => {
    restore.dispose();
    await closeAll();
  });
  afterEach(closeAll);

  it('leaves .tex files to the text editor, and offers itself above each slide', async () => {
    const deck = await file('lens.tex');
    const paper = await file(
      'paper.tex',
      '\\documentclass{article}\n\\begin{document}x\\end{document}\n',
    );
    await vscode.commands.executeCommand('vscode.open', deck);
    assert.ok(
      vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputText,
    );
    const lenses = async (uri: vscode.Uri) =>
      (
        await vscode.commands.executeCommand<vscode.CodeLens[]>(
          'vscode.executeCodeLensProvider',
          uri,
          20,
        )
      )
        .filter((lens) => lens.command?.command === 'acadus.slides.edit')
        .map((lens) => lens.range.start.line);
    assert.deepEqual(await lenses(deck), [3, 6]);
    await vscode.workspace.openTextDocument(paper);
    assert.deepEqual(await lenses(paper), []);
    const config = vscode.workspace.getConfiguration('acadus.slides');
    await config.update('codeLens', false, vscode.ConfigurationTarget.Workspace);
    assert.deepEqual(await lenses(deck), []);
    await config.update('codeLens', undefined, vscode.ConfigurationTarget.Workspace);
  });

  it('opens beside the source on the slide of the CodeLens, edits as one step and undoes', async () => {
    const deck = await file('beside.tex');
    await vscode.window.showTextDocument(deck, { viewColumn: vscode.ViewColumn.One });
    await vscode.commands.executeCommand('acadus.slides.edit', deck, 6);
    const session = await sessionOf(deck, 'panel', opened);
    assert.equal(session.slide, 1);
    assert.deepEqual(session.problems, []);

    await change(deck, 'panel', [['Two', 'Never']], lastVersion(session) - 1);
    await sleep(500);
    assert.ok(!textOf(deck).includes('Never'));

    await change(deck, 'panel', [
      ['One', 'Uno'],
      ['Two', 'Due'],
    ]);
    await has(deck, 'Due');
    await send(deck, 'panel', { type: 'notify', name: 'undo' });
    await waitFor(() => textOf(deck) === DECK, 10_000);
    await send(deck, 'panel', { type: 'notify', name: 'redo' });
    await has(deck, 'Uno');
    assert.ok(textOf(deck).includes('Due'));
    await (await vscode.workspace.openTextDocument(deck)).save();
  });

  it('is an editor of the file that shares the document and its undo with a second one', async () => {
    const deck = await file('shared.tex');
    await openCustom(deck);
    await vscode.window.showTextDocument(deck, { viewColumn: vscode.ViewColumn.Two });
    await change(deck, 'custom', [['One', 'Together']]);
    await has(deck, 'Together');
    // Unsaved: the file on disk is as before.
    assert.equal(await readFile(deck.fsPath, 'utf8'), DECK);
    await openCustom(deck);
    await send(deck, 'custom', { type: 'notify', name: 'undo' });
    await waitFor(() => textOf(deck) === DECK, 10_000);
  });

  it('keeps what an agent writes while the editor is open', async () => {
    const deck = await file('agent.tex');
    await openCustom(deck);
    await writeFile(deck.fsPath, DECK.replace('One', 'From the agent'));
    // At once: the editor has not read the file yet, and refuses the change of the older text.
    await change(deck, 'custom', [['Two', 'Too early']]);
    await has(deck, 'From the agent');
    const again = await sessionOf(deck, 'custom', (s) =>
      s.sent.some((m) => m.name === 'document' && m.payload.source!.includes('From the agent')),
    );
    assert.deepEqual(again.problems, []);
    await sleep(2500);
    if (!textOf(deck).includes('Too early')) await change(deck, 'custom', [['Two', 'Afterwards']]);
    await sleep(500);
    assert.ok(textOf(deck).includes('From the agent'));
    assert.ok(/Too early|Afterwards/.test(textOf(deck)));
    await vscode.commands.executeCommand('workbench.action.files.save');
    assert.ok((await readFile(deck.fsPath, 'utf8')).includes('From the agent'));
  });

  it('keeps the line endings of a CRLF file, and does not change a read only file', async () => {
    const crlf = await file('windows.tex', DECK.replaceAll('\n', '\r\n'));
    await openCustom(crlf);
    await change(crlf, 'custom', [['  One\n', '  One\n  More\n']]);
    await has(crlf, 'More');
    await vscode.commands.executeCommand('workbench.action.files.save');
    assert.ok((await readFile(crlf.fsPath, 'utf8')).includes('One\r\n  More\r\n'));

    const locked = await file('locked.tex');
    await chmod(locked.fsPath, 0o444);
    const session = await openCustom(locked);
    assert.equal(session.sent.find((m) => m.name === 'open')!.payload.editable, false);
    await change(locked, 'custom', [['One', 'Forced']]);
    await sleep(500);
    assert.equal(textOf(locked), DECK);
    await chmod(locked.fsPath, 0o644);
  });

  it('follows a file that is renamed in the Explorer', async () => {
    const deck = await file('before.tex');
    await vscode.window.showTextDocument(deck, { viewColumn: vscode.ViewColumn.One });
    await vscode.commands.executeCommand('acadus.slides.edit', deck, 3);
    await sessionOf(deck, 'panel', opened);
    const edit = new vscode.WorkspaceEdit();
    edit.renameFile(deck, at('after.tex'));
    await vscode.workspace.applyEdit(edit);
    await sessionOf(at('after.tex'), 'panel', opened);
    await change(at('after.tex'), 'panel', [['One', 'Renamed']]);
    await has(at('after.tex'), 'Renamed');
    await (await vscode.workspace.openTextDocument(at('after.tex'))).save();
    assert.ok(!(await exists('before.tex')));
  });

  it('makes a presentation from a template and opens it', async () => {
    window.inputAnswer = ({ prompt }) =>
      prompt?.startsWith('File name') ? 'talks/New talk' : '50% faster';
    await vscode.commands.executeCommand('acadus.slides.new');
    const made = at('talks/New talk.tex');
    await sessionOf(made, 'custom', opened);
    const text = await readFile(made.fsPath, 'utf8');
    assert.match(text, /\\documentclass(\[[^\]]*\])?\{beamer\}/);
    assert.ok(text.includes('50\\% faster'), text);
    assert.ok((window.picks.at(-1)?.entries.length ?? 0) > 2);
  });

  it('exports to PDF, and saves what the page exports', async function () {
    const deck = await file('export.tex');
    await openCustom(deck);
    const saved = path.join(path.dirname(deck.fsPath), 'from page.pptx');
    await answer(saved);
    await request(deck, 'custom', 'saveFile', {
      suggestedName: 'x',
      extension: 'pptx',
      dataBase64: Buffer.from('PK').toString('base64'),
    });
    await appears('from page.pptx');

    const tex = await promisify(execFile)('pdflatex', ['--version']).then(
      () => true,
      () => false,
    );
    await answer(at('out.pdf').fsPath);
    await vscode.commands.executeCommand('acadus.slides.exportPdf', deck);
    if (!tex) return this.skip();
    await appears('out.pdf');
    assert.equal((await readFile(at('out.pdf').fsPath)).subarray(0, 5).toString(), '%PDF-');
  });

  it('opens the dialogs of the page from the commands, and presents in the browser', async () => {
    const deck = await file('present.tex');
    await vscode.commands.executeCommand('acadus.slides.exportPowerPoint', deck);
    await sessionOf(deck, 'custom', (s) =>
      s.sent.some((m) => m.name === 'showDialog' && m.payload.dialog === 'export'),
    );
    await vscode.commands.executeCommand('acadus.slides.present', deck);
    await sessionOf(deck, 'custom', (s) =>
      s.sent.some((m) => m.name === 'showDialog' && m.payload.dialog === 'present'),
    );
    await request(deck, 'custom', 'present', { html: '<!DOCTYPE html><p>Slides</p>' });
    await sleep(1000);
    const shown = (await answer()) ?? [];
    assert.equal(shown.length, 1);
    assert.ok((await readFile(shown[0]!, 'utf8')).includes('<p>Slides</p>'));
  });

  it('closes with its tab', async () => {
    const deck = await file('close.tex');
    await openCustom(deck);
    await closeAll();
    await waitFor(() => vscode.window.tabGroups.all.every((g) => g.tabs.length === 0), 10_000);
    const left = await vscode.commands.executeCommand<SessionState[]>('acadus.slides.sessions');
    assert.deepEqual(left, []);
    await rename(deck.fsPath, `${deck.fsPath}.old`);
  });
});
