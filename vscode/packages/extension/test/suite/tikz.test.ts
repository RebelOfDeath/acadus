import * as assert from 'node:assert/strict';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import * as vscode from 'vscode';
import { getExtension, sleep, waitFor } from './util';

/** The part of an editor's state (`acadus.tikz.sessions`) that these tests read. */
interface SessionState {
  kind: 'panel' | 'custom';
  uri: string;
  figureIndex: number;
  ready: number;
  sent: { name: string; payload: { source?: string; version?: number; editable?: boolean } }[];
  problems: string[];
}

const sessions = (): Thenable<SessionState[]> =>
  vscode.commands.executeCommand<SessionState[]>('acadus.tikz.sessions').then((s) => s ?? []);

async function sessionOf(
  uri: vscode.Uri,
  kind: SessionState['kind'],
  predicate: (s: SessionState) => boolean = () => true,
  timeoutMs = 45_000,
): Promise<SessionState> {
  const started = Date.now();
  for (;;) {
    const all = await sessions();
    const found = all.find((s) => s.uri === uri.toString() && s.kind === kind);
    if (found && predicate(found)) return found;
    if (Date.now() - started > timeoutMs) {
      throw new Error(`Timed out waiting for the editor: ${JSON.stringify(all)}`);
    }
    await sleep(100);
  }
}

/** The page has loaded its engine (it says `ready` only then) and has been given the document. */
const opened = (s: SessionState): boolean => s.ready > 0 && s.sent.some((m) => m.name === 'open');

const lastVersion = (s: SessionState): number =>
  s.sent.filter((m) => m.name === 'open' || m.name === 'document').at(-1)!.payload.version!;

const PICTURE = (word: string): string =>
  `\\begin{tikzpicture}\n\\node[draw] {${word}};\n\\end{tikzpicture}\n`;
const PAPER = [
  '\\documentclass{article}',
  '\\usepackage{tikz}',
  '\\begin{document}',
  PICTURE('First'),
  PICTURE('Second'),
  '\\end{document}',
  '',
].join('\n');

let requestId = 1_000_000;

describe('the TikZ diagram editor', () => {
  let paper: vscode.Uri;
  let diagram: vscode.Uri;
  let crlf: vscode.Uri;
  let readonly: vscode.Uri;

  const file = async (name: string, text: string): Promise<vscode.Uri> => {
    const uri = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0]!.uri, name);
    await writeFile(uri.fsPath, text);
    return uri;
  };

  const send = (uri: vscode.Uri, kind: SessionState['kind'], message: unknown) =>
    vscode.commands.executeCommand('acadus.tikz.receive', uri.toString(), kind, message);

  const change = async (
    uri: vscode.Uri,
    kind: SessionState['kind'],
    find: string,
    replacement: string,
    baseVersion?: number,
  ): Promise<void> => {
    const document = await vscode.workspace.openTextDocument(uri);
    const source = document.getText().replaceAll('\r\n', '\n');
    const from = source.indexOf(find);
    assert.ok(from >= 0, `${find} is in the document`);
    await send(uri, kind, {
      type: 'request',
      id: requestId++,
      method: 'applyChange',
      params: {
        baseVersion: baseVersion ?? lastVersion(await sessionOf(uri, kind, opened)),
        range: { from, to: from + find.length },
        text: replacement,
        label: 'Test',
      },
    });
  };

  const textOf = (uri: vscode.Uri): string =>
    vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString())!.getText();

  before(async () => {
    const extension = getExtension();
    await waitFor(() => extension.isActive, 30_000);
    await extension.exports.shell.workspaces.ready;
    paper = await file('diagrams.tex', PAPER);
    diagram = await file('figure.tikz', PICTURE('Alone'));
    crlf = await file('windows.tikz', PICTURE('Windows').replaceAll('\n', '\r\n'));
    readonly = await file('locked.tikz', PICTURE('Locked'));
    await chmod(readonly.fsPath, 0o444);
  });

  after(async () => {
    await chmod(readonly.fsPath, 0o644);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  it('declares its commands, shows a CodeLens above each picture and can turn it off', async () => {
    const all = await vscode.commands.getCommands(true);
    for (const id of ['acadus.tikz.edit', 'acadus.tikz.new']) assert.ok(all.includes(id), id);
    await vscode.window.showTextDocument(paper);
    const lenses = async () =>
      (
        await vscode.commands.executeCommand<vscode.CodeLens[]>(
          'vscode.executeCodeLensProvider',
          paper,
          10,
        )
      ).filter((lens) => lens.command?.command === 'acadus.tikz.edit');
    assert.deepEqual(
      (await lenses()).map((lens) => lens.range.start.line),
      [3, 7],
    );
    const config = vscode.workspace.getConfiguration('acadus.tikz');
    await config.update('codeLens', false, vscode.ConfigurationTarget.Workspace);
    assert.equal((await lenses()).length, 0);
    await config.update('codeLens', undefined, vscode.ConfigurationTarget.Workspace);
  });

  it('opens beside the source, edits the document, follows its picture and undoes', async () => {
    await vscode.window.showTextDocument(paper, { viewColumn: vscode.ViewColumn.One });
    await vscode.commands.executeCommand('acadus.tikz.edit', paper, 1);
    let session = await sessionOf(paper, 'panel', opened);
    assert.equal(session.figureIndex, 1);
    assert.deepEqual(session.problems, []);
    assert.equal(session.sent.find((m) => m.name === 'open')!.payload.editable, true);

    // Text above, with a picture of its own: the panel stays on the second picture.
    const edit = new vscode.WorkspaceEdit();
    edit.insert(paper, new vscode.Position(3, 0), PICTURE('New'));
    await vscode.workspace.applyEdit(edit);
    session = await sessionOf(paper, 'panel', (s) => s.figureIndex === 2);

    const stale = lastVersion(session) - 1;
    await change(paper, 'panel', 'Second', 'Never', stale);
    await sleep(500);
    assert.ok(!textOf(paper).includes('Never'));

    await change(paper, 'panel', 'Second', 'Changed');
    await waitFor(() => textOf(paper).includes('{Changed}'), 10_000);

    await send(paper, 'panel', { type: 'notify', name: 'undo' });
    await waitFor(() => textOf(paper).includes('{Second}'), 10_000);
    await send(paper, 'panel', { type: 'notify', name: 'redo' });
    await waitFor(() => textOf(paper).includes('{Changed}'), 10_000);

    // The text editor is closed: a change still reaches the document. Closing with unsaved changes would ask.
    await (await vscode.workspace.openTextDocument(paper)).save();
    // Its tab is closed by name, since the panel can have the focus.
    const isPaper = (tab: vscode.Tab) =>
      tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === paper.toString();
    const tabs = vscode.window.tabGroups.all.flatMap((group) => group.tabs).filter(isPaper);
    assert.equal(tabs.length, 1);
    await vscode.window.tabGroups.close(tabs);
    await change(paper, 'panel', 'Changed', 'Unattended');
    await waitFor(() => textOf(paper).includes('{Unattended}'), 10_000);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  it('is an editor of .tikz files that shares the document with a second one', async () => {
    await vscode.commands.executeCommand('vscode.openWith', diagram, 'acadus.tikzEditor');
    await sessionOf(diagram, 'custom', opened);
    await vscode.commands.executeCommand('acadus.tikz.edit', diagram, 0);
    await sessionOf(diagram, 'panel', opened);
    await change(diagram, 'panel', 'Alone', 'Together');
    await waitFor(() => textOf(diagram).includes('{Together}'), 10_000);
    const other = await sessionOf(diagram, 'custom', (s) =>
      s.sent.some((m) => m.name === 'document' && m.payload.source!.includes('Together')),
    );
    assert.deepEqual(other.problems, []);
    // Unsaved: the file on disk is as before.
    assert.ok((await readFile(diagram.fsPath, 'utf8')).includes('{Alone}'));

    await vscode.commands.executeCommand('vscode.openWith', diagram, 'acadus.tikzEditor');
    await send(diagram, 'custom', { type: 'notify', name: 'undo' });
    await waitFor(() => textOf(diagram).includes('{Alone}'), 10_000);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  it('keeps the line endings of a CRLF file', async () => {
    await vscode.commands.executeCommand('vscode.openWith', crlf, 'acadus.tikzEditor');
    await sessionOf(crlf, 'custom', opened);
    await change(crlf, 'custom', '{Windows};\n', '{Windows};\n\\node at (1,0) {More};\n');
    await waitFor(() => textOf(crlf).includes('{More}'), 10_000);
    assert.equal(textOf(crlf).split('\r\n').length, textOf(crlf).split('\n').length);
    await vscode.commands.executeCommand('workbench.action.files.save');
    assert.ok((await readFile(crlf.fsPath, 'utf8')).includes('{Windows};\r\n\\node'));
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  it('does not change a read only file', async () => {
    await vscode.commands.executeCommand('vscode.openWith', readonly, 'acadus.tikzEditor');
    const session = await sessionOf(readonly, 'custom', opened);
    assert.equal(session.sent.find((m) => m.name === 'open')!.payload.editable, false);
    await change(readonly, 'custom', 'Locked', 'Forced');
    await sleep(500);
    assert.ok(textOf(readonly).includes('{Locked}'));
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  it('adds an image of the workspace that is dropped by its URI, and no other file', async () => {
    const root = vscode.workspace.workspaceFolders![0]!.uri;
    const image = vscode.Uri.joinPath(root, 'dropped.png');
    await writeFile(
      image.fsPath,
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64',
      ),
    );
    await vscode.commands.executeCommand('vscode.openWith', diagram, 'acadus.tikzEditor');
    await sessionOf(diagram, 'custom', opened);
    const before = await vscode.workspace.findFiles('**/dropped*.png');
    await send(diagram, 'custom', {
      type: 'request',
      id: requestId++,
      method: 'importUris',
      params: { uris: ['file:///etc/hostname.png', image.toString()] },
    });
    const started = Date.now();
    while ((await vscode.workspace.findFiles('**/dropped*.png')).length <= before.length) {
      assert.ok(Date.now() - started < 10_000, 'the image was copied to the figures folder');
      await sleep(100);
    }
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });
});
