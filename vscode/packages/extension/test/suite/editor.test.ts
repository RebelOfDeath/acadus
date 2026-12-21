import * as assert from 'node:assert/strict';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  type AcadusWorkspace,
  ProvenanceGraphServiceKey,
  StalenessDetectorKey,
} from '@acadus/core';
import { BindingCodeLenses } from '../../src/editor/codeLens';
import { BindingDecorations } from '../../src/editor/decorations';
import { BindingDiagnostics } from '../../src/editor/problems';
import { EditorEnv } from '../../src/editor/env';
import { BindingHoverProvider } from '../../src/editor/hover';
import { BindingInlayHints } from '../../src/editor/inlay';
import { activeTexPromotionEditor } from '../../src/editor/promotionEditor';
import { TexQuickFixes } from '../../src/editor/quickFixes';
import type { QuickPickRequest } from '../../src/platform/WindowPort';
import { RecordingWindow, acceptEveryReview, getExtension, sleep, waitFor } from './util';

/**
 * The editor features on a temporary copy of the iris-classification example: providers asked the way the
 * editor asks them (`vscode.execute*Provider`), the commands run through the command registry, the text and
 * the files checked afterwards. The producers are stand-ins (no numpy or matplotlib).
 */

class EditorWindow extends RecordingWindow {
  /** Which entry of a quick pick to choose: by its label. The first entry when unset. */
  pickLabel: ((request: QuickPickRequest) => string | undefined) | undefined;

  constructor() {
    super();
    this.pickAnswer = (request) => {
      const label = this.pickLabel?.(request);
      return label === undefined ? 0 : request.entries.findIndex((entry) => entry.label === label);
    };
  }
}

const folder = (): vscode.Uri => {
  const first = vscode.workspace.workspaceFolders?.[0];
  assert.ok(first, 'a folder is open');
  return first.uri;
};
const uriOf = (...parts: string[]): vscode.Uri => vscode.Uri.joinPath(folder(), ...parts);

async function readText(...parts: string[]): Promise<string> {
  return Buffer.from(await vscode.workspace.fs.readFile(uriOf(...parts))).toString('utf8');
}

async function open(...parts: string[]): Promise<vscode.TextEditor> {
  const document = await vscode.workspace.openTextDocument(uriOf(...parts));
  return await vscode.window.showTextDocument(document);
}

/** Make the document's editor the active one, which the commands act on, and return it. Other windows can take the focus. */
async function focused(document: vscode.TextDocument): Promise<vscode.TextEditor> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await vscode.window.showTextDocument(document, { preserveFocus: false });
    try {
      await waitFor(() => vscode.window.activeTextEditor?.document === document, 3000);
      break;
    } catch {
      // Try again: the window may have lost the focus between the two calls.
    }
  }
  const editor = vscode.window.activeTextEditor;
  assert.ok(editor && editor.document === document, `${document.fileName} is the active editor`);
  return editor;
}

function positionOf(document: vscode.TextDocument, needle: string, delta = 0): vscode.Position {
  const index = document.getText().indexOf(needle);
  assert.ok(index >= 0, `"${needle}" is in ${document.fileName}`);
  return document.positionAt(index + delta);
}

async function hoverTexts(uri: vscode.Uri, position: vscode.Position): Promise<string> {
  const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
    'vscode.executeHoverProvider',
    uri,
    position,
  );
  return hovers
    .flatMap((hover) => hover.contents)
    .map((content) => (typeof content === 'string' ? content : content.value))
    .join('\n\n');
}

function acadusDiagnostics(uri: vscode.Uri): vscode.Diagnostic[] {
  return vscode.languages.getDiagnostics(uri).filter((d) => d.source === 'Acadus');
}

async function actionsAt(uri: vscode.Uri, range: vscode.Range): Promise<vscode.CodeAction[]> {
  return await vscode.commands.executeCommand<vscode.CodeAction[]>(
    'vscode.executeCodeActionProvider',
    uri,
    range,
  );
}

/** Set the selections and the text of an editor through the editor API, as typing would. */
async function setText(editor: vscode.TextEditor, text: string): Promise<void> {
  await editor.edit((builder) =>
    builder.replace(
      new vscode.Range(
        editor.document.positionAt(0),
        editor.document.positionAt(editor.document.getText().length),
      ),
      text,
    ),
  );
}

describe('Editor features on the iris-classification example', function () {
  this.timeout(120_000);
  let workspace: AcadusWorkspace;
  let window: EditorWindow;
  let restore: { dispose(): void } | undefined;
  let mainTex: vscode.TextEditor;

  before(async function () {
    const extension = getExtension();
    await waitFor(() => extension.isActive, 30_000);
    await extension.exports.shell.workspaces.ready;
    const found = extension.exports.shell.workspaces.list()[0];
    assert.ok(found, 'the example is a tracked Acadus workspace');
    workspace = found;
    window = new EditorWindow();
    window.answer = (request) => (request.modal ? request.buttons[0]?.title : undefined);
    restore = extension.exports.shell.platform.window.substitute(window);
    acceptEveryReview(extension);
    mainTex = await open('paper', 'main.tex');
    // The model is ready once the startup steps ran: the hover then knows the artifact.
    await waitFor(
      () => workspace.get(ProvenanceGraphServiceKey).graph().producers.length > 0,
      30_000,
    );
    await waitFor(() => acadusDiagnostics(mainTex.document.uri).length > 0, 30_000);
  });

  after(async () => {
    restore?.dispose();
    await vscode.workspace
      .getConfiguration('acadus')
      .update('autoRegen.onSave', undefined, vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  describe('on a manuscript where nothing was produced yet', () => {
    it('warns on a value that was never produced, on the whole macro (MAN-25)', () => {
      const text = mainTex.document.getText();
      const warnings = acadusDiagnostics(mainTex.document.uri).filter((d) =>
        / is out of date: never produced\. /.test(d.message),
      );
      assert.ok(warnings.length >= 5, `${warnings.length} warnings`);
      const acc = warnings.find((d) => mainTex.document.getText(d.range) === '\\acadusvalue{acc}');
      assert.ok(acc, 'the warning on \\acadusvalue{acc}');
      assert.equal(
        acc.message,
        'acc is out of date: never produced. Its producer is train; regenerate it from the Acadus view or the Regenerate code lens.',
      );
      assert.equal(acc.severity, vscode.DiagnosticSeverity.Warning);
      assert.equal(acc.code, 'never_produced');
      assert.ok(text.includes('\\acadusvalue{acc}'));
    });

    it('shows the provenance and the reason in the hover (MAN-21 to MAN-23)', async () => {
      const position = positionOf(mainTex.document, '\\acadusvalue{acc}', 4);
      const hover = await hoverTexts(mainTex.document.uri, position);
      assert.match(hover, /\*\*acc\*\*/);
      assert.match(hover, /Produced by: scripts\/train\.py/);
      assert.match(hover, /Output: results\/metrics\.json/);
      assert.match(hover, /Never produced/);
      assert.match(hover, /Regenerate and Propagate/);
      assert.match(hover, /Go to Producer/);
    });

    it('offers Regenerate and Propagate as a quick fix on the line, with the diagnostic (MAN-27, RUN-45)', async () => {
      const position = positionOf(mainTex.document, '\\acadusvalue{acc}', 4);
      const actions = await actionsAt(mainTex.document.uri, new vscode.Range(position, position));
      const regenerate = actions.find((a) => a.title === 'Regenerate and Propagate');
      assert.ok(regenerate, actions.map((a) => a.title).join(', '));
      assert.equal(regenerate.kind?.value, 'quickfix');
      assert.equal(regenerate.command?.command, 'acadus.editor.regenerate');
    });

    it('puts a code lens with the actions above a stale binding and above a figure comment (MAN-21)', async () => {
      const lenses = await vscode.commands.executeCommand<vscode.CodeLens[]>(
        'vscode.executeCodeLensProvider',
        mainTex.document.uri,
      );
      const accLine = positionOf(mainTex.document, '\\acadusvalue{acc}').line;
      // One lens per producer and paragraph: it sits above the first stale binding of the paragraph.
      let start = accLine;
      while (start > 0 && !mainTex.document.lineAt(start - 1).isEmptyOrWhitespace) start -= 1;
      const titles = lenses
        .filter((lens) => lens.range.start.line >= start && lens.range.start.line <= accLine)
        .map((lens) => lens.command?.title);
      assert.ok(
        titles.some((t) => t?.includes('Regenerate')),
        titles.join(', '),
      );
      assert.ok(titles.some((t) => t?.includes('Explain Freshness')));
      assert.ok(titles.some((t) => t?.includes('Go to Producer')));
      const figureLine = positionOf(mainTex.document, '% acadus:figure id=fig_pairplot').line;
      assert.ok(lenses.some((lens) => lens.range.start.line === figureLine));
    });

    it('reports an unknown id on the whole macro and leaves prose that mentions the macro alone', async () => {
      const original = mainTex.document.getText();
      await mainTex.edit((builder) =>
        builder.insert(
          new vscode.Position(0, 0),
          'Unknown \\acadusvalue{nope} and \\texttt{\\textbackslash acadusvalue}.\n',
        ),
      );
      try {
        await waitFor(
          () => acadusDiagnostics(mainTex.document.uri).some((d) => d.message.includes('nope')),
          5000,
        );
        const unknown = acadusDiagnostics(mainTex.document.uri).filter((d) =>
          d.message.startsWith('Unknown artifact id'),
        );
        assert.deepEqual(
          unknown.map((d) => d.message),
          ['Unknown artifact id: nope'],
        );
        assert.equal(mainTex.document.getText(unknown[0]?.range), '\\acadusvalue{nope}');
        const hover = await hoverTexts(mainTex.document.uri, new vscode.Position(0, 12));
        assert.match(hover, /Unknown artifact, check manifest\.yaml/);
      } finally {
        await setText(mainTex, original);
      }
    });
  });

  describe('after Regenerate All Stale', () => {
    before(async () => {
      await vscode.commands.executeCommand('acadus.regenerateAllStale');
      await waitFor(
        () => acadusDiagnostics(mainTex.document.uri).every((d) => d.code === 'unknown_artifact'),
        20_000,
      );
    });

    it('has no warnings, the value in the hover and a fresh gutter state (MAN-21, MAN-22)', async () => {
      assert.deepEqual(
        acadusDiagnostics(mainTex.document.uri).map((d) => d.message),
        [],
      );
      const hover = await hoverTexts(
        mainTex.document.uri,
        positionOf(mainTex.document, '\\acadusvalue{acc}', 4),
      );
      assert.match(hover, /\*\*acc\*\* = `93\.33%`/);
      assert.match(hover, /Value from results\/metrics\.json/);
      assert.match(hover, /Last produced at commit:/);
      assert.doesNotMatch(hover, /Regenerate and Propagate/);
    });

    it('shows `= value` after the closing brace of each value macro (MAN-24)', async () => {
      const hints = await vscode.commands.executeCommand<vscode.InlayHint[]>(
        'vscode.executeInlayHintProvider',
        mainTex.document.uri,
        new vscode.Range(0, 0, mainTex.document.lineCount, 0),
      );
      const labels = hints.map((h) => (typeof h.label === 'string' ? h.label : ''));
      assert.ok(labels.includes('= 93.33%'), labels.slice(0, 8).join(' | '));
      const accEnd = positionOf(
        mainTex.document,
        '\\acadusvalue{acc}',
        '\\acadusvalue{acc}'.length,
      );
      assert.ok(
        hints.some((h) => h.position.isEqual(accEnd) && (h.label as string) === '= 93.33%'),
        'the hint of acc sits behind its closing brace',
      );
    });

    it('gives a fresh value macro no code lens, and a figure comment two (default mode)', async () => {
      const lenses = await vscode.commands.executeCommand<vscode.CodeLens[]>(
        'vscode.executeCodeLensProvider',
        mainTex.document.uri,
      );
      const accLine = positionOf(mainTex.document, '\\acadusvalue{acc}').line;
      assert.equal(lenses.filter((l) => l.range.start.line === accLine).length, 0);
      const figureLine = positionOf(mainTex.document, '% acadus:figure id=fig_pairplot').line;
      assert.deepEqual(
        lenses
          .filter((l) => l.range.start.line === figureLine)
          .map((l) => l.command?.command)
          .sort(),
        ['acadus.explainFreshness', 'acadus.goToProducer'],
      );
    });

    it('turns stale when the producer script changes, and fresh again after Regenerate and Propagate (MAN-21, MAN-27)', async () => {
      const script = uriOf('scripts', 'train.py');
      const original = await readText('scripts', 'train.py');
      await vscode.workspace.fs.writeFile(script, Buffer.from(`${original}\n# edited\n`));
      await waitFor(() => acadusDiagnostics(mainTex.document.uri).length > 0, 15_000);
      const diagnostic = acadusDiagnostics(mainTex.document.uri).find(
        (d) => mainTex.document.getText(d.range) === '\\acadusvalue{acc}',
      );
      assert.equal(diagnostic?.code, 'input_changed');
      const hover = await hoverTexts(
        mainTex.document.uri,
        positionOf(mainTex.document, '\\acadusvalue{acc}', 4),
      );
      assert.match(hover, /Input changed/);

      await vscode.commands.executeCommand('acadus.editor.regenerate', mainTex.document.uri, 'acc');
      await waitFor(() => acadusDiagnostics(mainTex.document.uri).length === 0, 20_000);
      assert.deepEqual(
        (await workspace.get(StalenessDetectorKey).allStale()).filter((s) => s.reason !== 'NONE'),
        [],
      );
    });

    it('runs Update to the latest result and says the value does not read an experiment', async () => {
      window.messages.length = 0;
      await vscode.commands.executeCommand('acadus.updateToLatestResult', 'acc');
      await waitFor(() => window.texts().some((t) => t.startsWith('Experiment result:')), 10_000);
      assert.ok(
        window.progress.some((p) => p.title === 'Acadus: updating acc to the latest result'),
      );
      assert.ok(
        window.messages.some(
          (m) => m.severity === 'warning' && m.message.startsWith('Experiment result:'),
        ),
        window.texts().join('\n'),
      );
    });
  });

  describe('Bind as Figure (MAN-28)', () => {
    let scratch: vscode.TextEditor;
    const include = '    \\includegraphics[width=0.5\\linewidth]{figures/training_loss.pdf}';

    before(async () => {
      await vscode.workspace.fs.writeFile(
        uriOf('paper', 'scratch.tex'),
        Buffer.from(`\\begin{figure}\n${include}\n\\end{figure}\nplain line\n`),
      );
      scratch = await open('paper', 'scratch.tex');
    });

    after(async () => {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await rm(path.join(folder().fsPath, 'paper', 'scratch.tex'), { force: true });
    });

    it('sets the context keys from the caret line', async () => {
      const keys = getExtension().exports.shell.contextKeys;
      scratch = await focused(scratch.document);
      scratch.selection = new vscode.Selection(1, 6, 1, 6);
      await waitFor(() => keys.get('acadus.caretOnIncludegraphics') === true, 3000);
      assert.equal(keys.get('acadus.caretOnBinding'), false);
      scratch.selection = new vscode.Selection(3, 0, 3, 0);
      await waitFor(() => keys.get('acadus.caretOnIncludegraphics') === false, 3000);
    });

    it('offers the quick fix on the include line and not on another', async () => {
      const on = await actionsAt(scratch.document.uri, new vscode.Range(1, 6, 1, 6));
      assert.ok(on.some((a) => a.title === 'Bind as Figure'));
      const off = await actionsAt(scratch.document.uri, new vscode.Range(3, 0, 3, 0));
      assert.ok(!off.some((a) => a.title === 'Bind as Figure'));
    });

    it('puts the comment above the line with its indentation, saves, and undoes in one step', async () => {
      scratch = await focused(scratch.document);
      scratch.selection = new vscode.Selection(1, 6, 1, 6);
      window.pickLabel = (request) =>
        request.entries.find((entry) => entry.label.startsWith('fig_loss '))?.label;
      await vscode.commands.executeCommand('acadus.bindFigure');
      const lines = scratch.document.getText().split('\n');
      assert.equal(lines[1], '    % acadus:figure id=fig_loss');
      assert.equal(lines[2], include);
      assert.equal(scratch.document.isDirty, false, 'the document was saved');
      assert.match(await readText('paper', 'scratch.tex'), /% acadus:figure id=fig_loss/);
      assert.ok(
        window.picks[0]?.entries.some(
          (entry) => entry.label === 'fig_loss (figures/training_loss.pdf)',
        ),
      );
      assert.equal(window.picks[0]?.title, 'Bind Image to Figure Artifact');

      // `undo` acts on the focused editor, and another window can take the focus. Undo again only while the
      // comment is still there after a wait, which means the first undo went to another editor.
      for (let attempt = 0; attempt < 4; attempt += 1) {
        scratch = await focused(scratch.document);
        await vscode.commands.executeCommand('undo');
        try {
          await waitFor(() => !scratch.document.getText().includes('acadus:figure'), 1500);
          break;
        } catch {
          // The undo did not reach this editor; try again with the focus restored.
        }
      }
      assert.ok(
        !scratch.document.getText().includes('acadus:figure'),
        'one undo removes the comment',
      );
      // Leave the file as it was at the start for the tests that follow.
      await scratch.document.save();
    });

    it('binds in a file with CRLF line endings and keeps them', async () => {
      await vscode.workspace.fs.writeFile(
        uriOf('paper', 'crlf.tex'),
        Buffer.from('a\r\n  \\includegraphics{figures/training_loss.pdf}\r\nb\r\n'),
      );
      const crlf = await focused((await open('paper', 'crlf.tex')).document);
      try {
        crlf.selection = new vscode.Selection(1, 4, 1, 4);
        window.pickLabel = (request) =>
          request.entries.find((entry) => entry.label.startsWith('fig_loss '))?.label;
        await vscode.commands.executeCommand('acadus.bindFigure');
        assert.equal(
          crlf.document.getText(),
          'a\r\n  % acadus:figure id=fig_loss\r\n  \\includegraphics{figures/training_loss.pdf}\r\nb\r\n',
        );
        assert.equal(crlf.document.eol, vscode.EndOfLine.CRLF);
      } finally {
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        await rm(path.join(folder().fsPath, 'paper', 'crlf.tex'), { force: true });
        scratch = await open('paper', 'scratch.tex');
      }
    });

    it('does not bind a line that a comment binds already', async () => {
      scratch = await focused(scratch.document);
      await scratch.edit((builder) =>
        builder.insert(new vscode.Position(1, 0), '    % acadus:figure id=fig_loss\n'),
      );
      scratch.selection = new vscode.Selection(2, 6, 2, 6);
      window.messages.length = 0;
      window.picks.length = 0;
      const before = scratch.document.getText();
      await vscode.commands.executeCommand('acadus.bindFigure');
      assert.equal(scratch.document.getText(), before);
      assert.equal(window.picks.length, 0);
      assert.ok(
        window.texts().some((t) => t.includes('already bound')),
        window.texts().join('\n'),
      );
    });
  });

  describe('formatting toggles (MAN-29, MAN-30, ACT-32 to ACT-35)', () => {
    let scratch: vscode.TextEditor;
    const file = path.join('paper', 'toggles.tex');

    before(async () => {
      await vscode.workspace.fs.writeFile(uriOf(file), Buffer.from('x\n'));
      scratch = await open('paper', 'toggles.tex');
    });

    after(async () => {
      await vscode.commands.executeCommand('workbench.action.files.revert');
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await rm(path.join(folder().fsPath, file), { force: true });
    });

    /** Text with `<selection>..</selection>` or `<caret>` markers into the editor; returns what to expect later. */
    async function arrange(marked: string): Promise<void> {
      const open = marked.indexOf('<selection>');
      let text: string;
      let selection: vscode.Selection;
      if (open >= 0) {
        text = marked.replace('<selection>', '').replace('</selection>', '');
        const end = marked.indexOf('</selection>') - '<selection>'.length;
        await setText(scratch, text);
        selection = new vscode.Selection(
          scratch.document.positionAt(open),
          scratch.document.positionAt(end),
        );
      } else {
        const caret = marked.indexOf('<caret>');
        text = marked.replace('<caret>', '');
        await setText(scratch, text);
        selection = new vscode.Selection(
          scratch.document.positionAt(caret),
          scratch.document.positionAt(caret),
        );
      }
      scratch.selection = selection;
    }

    const cases: [string, string, string, string][] = [
      [
        'testBoldWrapsSelection',
        'acadus.toggleBold',
        'hello <selection>world</selection> end',
        'hello \\textbf{world} end',
      ],
      [
        'testBoldUnwrapsInnerSelectionOfAlreadyBoldedText',
        'acadus.toggleBold',
        'hello \\textbf{<selection>world</selection>} end',
        'hello world end',
      ],
      [
        'testBoldUnwrapsWhenWholeMacroSelected',
        'acadus.toggleBold',
        'hello <selection>\\textbf{world}</selection> end',
        'hello world end',
      ],
      [
        'testItalicWrapsSelection',
        'acadus.toggleItalic',
        '<selection>word</selection>',
        '\\textit{word}',
      ],
      [
        'testUnderlineTogglesBackAndForth',
        'acadus.toggleUnderline',
        '<selection>word</selection>',
        '\\underline{word}',
      ],
      [
        'testLinkUnwrapsSelectionInsideLink',
        'acadus.toggleLink',
        'hello \\href{https://example.com}{<selection>world</selection>} end',
        'hello world end',
      ],
      [
        'testBoldUnwrapsWhenCaretInsideWithNoSelection',
        'acadus.toggleBold',
        'hello \\textbf{wo<caret>rld} end',
        'hello world end',
      ],
      [
        'testBoldUnwrapsWhenSelectionIsSubsetOfInnerText',
        'acadus.toggleBold',
        'hello \\textbf{w<selection>orl</selection>d} end',
        'hello world end',
      ],
      [
        'testBoldDoesNotNestWhenRetoggledWithoutSelection',
        'acadus.toggleBold',
        'hello \\textbf{world<caret>} end',
        'hello world end',
      ],
      [
        'testLinkUnwrapsWhenCaretInsideWithNoSelection',
        'acadus.toggleLink',
        'hello \\href{https://example.com}{wo<caret>rld} end',
        'hello world end',
      ],
    ];
    for (const [name, command, input, expected] of cases) {
      it(`${name}, and undo restores the text in one step`, async () => {
        await arrange(input);
        const before = scratch.document.getText();
        await vscode.commands.executeCommand(command);
        assert.equal(scratch.document.getText(), expected);
        await vscode.commands.executeCommand('undo');
        assert.equal(scratch.document.getText(), before);
      });
    }

    it('keeps the selection on the inner text so a second press unwraps (underline back and forth)', async () => {
      await arrange('<selection>word</selection>');
      await vscode.commands.executeCommand('acadus.toggleUnderline');
      assert.equal(scratch.document.getText(scratch.selection), 'word');
      await vscode.commands.executeCommand('acadus.toggleUnderline');
      assert.equal(scratch.document.getText(), 'word');
    });

    it('wraps a selection in a link with the URL asked for, and Escape changes nothing (MAN-30)', async () => {
      await arrange('hello <selection>world</selection> end');
      window.inputs.length = 0;
      window.inputAnswer = () => 'https://example.com';
      await vscode.commands.executeCommand('acadus.toggleLink');
      assert.equal(scratch.document.getText(), 'hello \\href{https://example.com}{world} end');
      assert.equal(scratch.document.getText(scratch.selection), 'world');
      assert.equal(window.inputs[0]?.title, 'Acadus: Insert Link');
      assert.equal(window.inputs[0]?.prompt, 'Enter URL:');
      assert.equal(window.inputs[0]?.value, 'https://');

      await arrange('hello <selection>world</selection> end');
      window.inputAnswer = () => undefined;
      await vscode.commands.executeCommand('acadus.toggleLink');
      assert.equal(scratch.document.getText(), 'hello world end');
    });

    it('inserts an empty command at a caret and puts the caret between the braces', async () => {
      await arrange('a <caret>b');
      await vscode.commands.executeCommand('acadus.toggleBold');
      assert.equal(scratch.document.getText(), 'a \\textbf{}b');
      assert.equal(scratch.document.offsetAt(scratch.selection.active), 'a \\textbf{'.length);
    });

    it('toggles every cursor at once, in one undo step', async () => {
      await setText(scratch, 'aa bb cc');
      scratch.selections = [new vscode.Selection(0, 0, 0, 2), new vscode.Selection(0, 6, 0, 8)];
      await vscode.commands.executeCommand('acadus.toggleBold');
      assert.equal(scratch.document.getText(), '\\textbf{aa} bb \\textbf{cc}');
      assert.deepEqual(
        scratch.selections.map((s) => scratch.document.getText(s)),
        ['aa', 'cc'],
      );
      await vscode.commands.executeCommand('undo');
      assert.equal(scratch.document.getText(), 'aa bb cc');
    });

    it('works in a file with CRLF line endings', async () => {
      await vscode.commands.executeCommand('workbench.action.files.revert');
      await vscode.workspace.fs.writeFile(uriOf(file), Buffer.from('one\r\ntwo three\r\nfour\r\n'));
      await vscode.commands.executeCommand('workbench.action.files.revert');
      assert.equal(scratch.document.eol, vscode.EndOfLine.CRLF);
      scratch.selection = new vscode.Selection(1, 4, 1, 9);
      await vscode.commands.executeCommand('acadus.toggleBold');
      assert.equal(scratch.document.getText(), 'one\r\ntwo \\textbf{three}\r\nfour\r\n');
      assert.equal(scratch.document.getText(scratch.selection), 'three');
      await vscode.commands.executeCommand('acadus.toggleBold');
      assert.equal(scratch.document.getText(), 'one\r\ntwo three\r\nfour\r\n');
    });
  });

  describe('Declare as artifact in Python (PRV-18, ACT-42)', () => {
    let script: vscode.TextEditor;

    before(async () => {
      await vscode.workspace.fs.writeFile(
        uriOf('scripts', 'plot.py'),
        Buffer.from(
          'import matplotlib.pyplot as plt\nplt.plot([1, 2])\nplt.savefig("figures/loss2.png")\nprint("x")\n',
        ),
      );
      script = await open('scripts', 'plot.py');
    });

    it('offers the quick fix on a call that writes a figure and not on print', async () => {
      const call = await actionsAt(script.document.uri, new vscode.Range(2, 14, 2, 14));
      assert.ok(
        call.some((a) => a.title === 'Acadus: Declare as artifact'),
        call.map((a) => a.title).join(', '),
      );
      const print = await actionsAt(script.document.uri, new vscode.Range(3, 2, 3, 2));
      assert.ok(!print.some((a) => a.title === 'Acadus: Declare as artifact'));
    });
  });

  describe('the manifest (PRV-15, PRV-16, DSK-03)', () => {
    let manifest: vscode.TextEditor;

    before(async () => {
      manifest = await open('.acadus', 'manifest.yaml');
    });

    it('completes the artifact kinds after `kind:`', async () => {
      const original = manifest.document.getText();
      await manifest.edit((builder) => builder.insert(new vscode.Position(0, 0), 'kind: \n'));
      try {
        const list = await vscode.commands.executeCommand<vscode.CompletionList>(
          'vscode.executeCompletionItemProvider',
          manifest.document.uri,
          new vscode.Position(0, 6),
        );
        const labels = list.items.map((item) =>
          typeof item.label === 'string' ? item.label : item.label.label,
        );
        for (const kind of ['figure', 'value', 'values'])
          assert.ok(labels.includes(kind), labels.join(','));
      } finally {
        await setText(manifest, original);
      }
    });

    it('completes project files after `script:`, without hidden folders and virtual environments', async () => {
      await mkdir(path.join(folder().fsPath, '.venvish'), { recursive: true });
      await writeFile(path.join(folder().fsPath, '.venvish', 'hidden.py'), '');
      const original = manifest.document.getText();
      await manifest.edit((builder) => builder.insert(new vscode.Position(0, 0), 'script: \n'));
      try {
        const list = await vscode.commands.executeCommand<vscode.CompletionList>(
          'vscode.executeCompletionItemProvider',
          manifest.document.uri,
          new vscode.Position(0, 8),
        );
        const labels = list.items.map((item) =>
          typeof item.label === 'string' ? item.label : item.label.label,
        );
        assert.ok(labels.includes('scripts/train.py'), labels.slice(0, 10).join(','));
        assert.ok(labels.includes('paper/main.tex'));
        assert.ok(!labels.some((l) => l.startsWith('.venvish') || l.startsWith('.git/')));
      } finally {
        await setText(manifest, original);
        await rm(path.join(folder().fsPath, '.venvish'), { recursive: true, force: true });
      }
    });

    it('flags a missing path on the artifact within a second of the edit, and a wrong kind with the allowed ones', async () => {
      const original = manifest.document.getText();
      const index = original.indexOf(
        '        path: results/metrics.json\n        selector: $.accuracy',
      );
      assert.ok(index >= 0);
      const start = manifest.document.positionAt(index);
      const end = manifest.document.positionAt(
        index + '        path: results/metrics.json\n'.length,
      );
      await manifest.edit((builder) => builder.delete(new vscode.Range(start, end)));
      try {
        const began = Date.now();
        await waitFor(
          () =>
            vscode.languages
              .getDiagnostics(manifest.document.uri)
              .some((d) => d.message.includes("Missing required property 'path'")),
          3000,
        );
        assert.ok(Date.now() - began < 1500, `took ${Date.now() - began} ms`);
        const diagnostic = vscode.languages
          .getDiagnostics(manifest.document.uri)
          .find((d) => d.message.includes("'path'"));
        assert.equal(diagnostic?.source, 'Acadus');
        assert.equal(diagnostic?.severity, vscode.DiagnosticSeverity.Error);
      } finally {
        await setText(manifest, original);
      }
      await waitFor(
        () =>
          !vscode.languages
            .getDiagnostics(manifest.document.uri)
            .some((d) => d.source === 'Acadus'),
        5000,
      );
      const kindIndex = original.indexOf('kind: figure');
      await manifest.edit((builder) =>
        builder.replace(
          new vscode.Range(
            manifest.document.positionAt(kindIndex + 6),
            manifest.document.positionAt(kindIndex + 12),
          ),
          'image',
        ),
      );
      try {
        await waitFor(
          () =>
            vscode.languages
              .getDiagnostics(manifest.document.uri)
              .some((d) => d.message.includes('figure')),
          3000,
        );
        const message = vscode.languages
          .getDiagnostics(manifest.document.uri)
          .map((d) => d.message)
          .find((m) => m.includes('one of'));
        assert.match(message ?? '', /one of figure, value/);
      } finally {
        await setText(manifest, original);
      }
    });
  });

  describe('auto-regenerate on save (RUN-46, XC-72)', () => {
    async function runCount(): Promise<number> {
      const names = await readdir(path.join(folder().fsPath, '.acadus', 'runs'));
      return names.filter((n) => n.startsWith('train-') && n.endsWith('.json')).length;
    }

    it('does nothing with the setting off, and reruns a fast stale producer once with it on', async () => {
      await vscode.commands.executeCommand('acadus.regenerateAllStale');
      const script = await open('scripts', 'train.py');
      const base = await runCount();

      await script.edit((builder) => builder.insert(new vscode.Position(0, 0), '# off\n'));
      await script.document.save();
      await sleep(2500);
      assert.equal(await runCount(), base, 'the setting is off, so nothing ran');

      await vscode.workspace
        .getConfiguration('acadus')
        .update('autoRegen.onSave', true, vscode.ConfigurationTarget.Global);
      await script.edit((builder) => builder.insert(new vscode.Position(0, 0), '# on\n'));
      await script.document.save();
      const deadline = Date.now() + 25_000;
      let count = base;
      while (Date.now() < deadline) {
        count = await runCount();
        if (count > base) break;
        await sleep(250);
      }
      assert.equal(count, base + 1, 'the producer ran once after the save');
      await sleep(1500);
      assert.equal(await runCount(), base + 1, 'and only once');
    });
  });
});

describe('Experiment promotion editor (IDX-15)', function () {
  this.timeout(60_000);

  it('inserts at the caret as one undoable edit, moves the caret behind it and saves; none without a .tex editor', async () => {
    await getExtension().activate();
    const file = uriOf('paper', 'promote.tex');
    await vscode.workspace.fs.writeFile(file, Buffer.from('Accuracy was .\r\nnext\r\n'));
    try {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      assert.equal(activeTexPromotionEditor(), null, 'no editor, no promotion target');
      const editor = await open('paper', 'promote.tex');
      editor.selection = new vscode.Selection(0, 13, 0, 13);
      const target = activeTexPromotionEditor();
      assert.ok(target);
      assert.equal(await target.insertAtCaret('\\acadusvalue{acc}'), true);
      assert.equal(editor.document.getText(), 'Accuracy was \\acadusvalue{acc}.\r\nnext\r\n');
      assert.equal(editor.document.isDirty, false, 'saved');
      assert.equal(
        editor.document.offsetAt(editor.selection.active),
        13 + '\\acadusvalue{acc}'.length,
      );
      await vscode.commands.executeCommand('undo');
      assert.equal(editor.document.getText(), 'Accuracy was .\r\nnext\r\n', 'one undo removes it');

      const python = await open('scripts', 'train.py');
      assert.equal(activeTexPromotionEditor(), null, 'a Python editor is no target');
      void python;
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await rm(file.fsPath, { force: true });
    }
  });
});

/**
 * Latency of every provider on a 2000-line manuscript with 200 bindings: the first call after an edit (which
 * parses the visible document once for all providers) and the calls after it. Each must stay under 20 ms.
 */
describe('Provider latency on a 2000-line .tex file with 200 bindings', function () {
  this.timeout(120_000);
  const BUDGET_MS = 20;
  let env: EditorEnv;
  let editor: vscode.TextEditor;
  const disposables: { dispose(): unknown }[] = [];

  function percentile(values: number[], p: number): number {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
  }

  function measure(name: string, runs: number, work: () => unknown): number {
    const times: number[] = [];
    for (let i = 0; i < runs; i += 1) {
      const started = performance.now();
      work();
      times.push(performance.now() - started);
    }
    const p95 = percentile(times, 0.95);
    console.log(
      `      ${name}: median ${percentile(times, 0.5).toFixed(2)} ms, p95 ${p95.toFixed(2)} ms, max ${Math.max(...times).toFixed(2)} ms`,
    );
    return p95;
  }

  before(async () => {
    const extension = getExtension();
    await extension.activate();
    const workspace = extension.exports.shell.workspaces.list()[0];
    assert.ok(workspace);
    await vscode.commands.executeCommand('acadus.regenerateAllStale');
    const ids = [...workspace.get(ProvenanceGraphServiceKey).graph().producers]
      .flatMap((producer) => producer.artifacts)
      .filter((artifact) => artifact.kind === 'value')
      .map((artifact) => artifact.id);
    const lines: string[] = ['\\documentclass{article}', '\\begin{document}'];
    let bindings = 0;
    for (let line = 0; lines.length < 2000 || bindings < 200; line += 1) {
      if (line % 10 === 0 && bindings < 200) {
        lines.push(
          `Sentence ${line} with \\acadusvalue{${ids[bindings % ids.length]}} and more words around it, ${'x'.repeat(40)}.`,
        );
        bindings += 1;
      } else if (line % 97 === 0) {
        lines.push(`% acadus:figure id=fig_loss`, '\\includegraphics{figures/training_loss.pdf}');
      } else {
        lines.push(
          `Plain filler text number ${line}, with some \\emph{markup} and $x_${line}$ inline math.`,
        );
      }
    }
    lines.push('\\end{document}', '');
    assert.ok(bindings >= 200);
    await vscode.workspace.fs.writeFile(uriOf('paper', 'perf.tex'), Buffer.from(lines.join('\n')));
    editor = await open('paper', 'perf.tex');
    env = new EditorEnv(extension.exports.shell);
    disposables.push(env);
    await env.start(workspace);
    assert.ok(env.snapshotOf(editor.document)?.ready);
  });

  after(async () => {
    for (const disposable of disposables) disposable.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await rm(path.join(folder().fsPath, 'paper', 'perf.tex'), { force: true });
  });

  it('keeps every provider under 20 ms, cold after an edit and warm', async () => {
    const { document } = editor;
    assert.ok(document.lineCount >= 2000, `${document.lineCount} lines`);
    const hover = new BindingHoverProvider(env);
    const hints = new BindingInlayHints(env);
    const lenses = new BindingCodeLenses(env);
    const fixes = new TexQuickFixes(env);
    const diagnostics = new BindingDiagnostics(env);
    const decorations = new BindingDecorations(env, getExtension().extensionUri);
    disposables.push(hints, lenses, diagnostics, decorations);
    const whole = new vscode.Range(0, 0, document.lineCount, 0);
    const accOffsets = [...document.getText().matchAll(/\\acadusvalue\{[A-Za-z0-9_]+\}/g)].map(
      (m) => m.index + 5,
    );
    assert.ok(accOffsets.length >= 200, `${accOffsets.length} macros`);
    const noToken = new vscode.CancellationTokenSource().token;
    const noContext = {
      diagnostics: [],
      triggerKind: 1,
      only: undefined,
    } as vscode.CodeActionContext;

    const providers: [string, () => unknown][] = [
      ['hover', () => hover.provideHover(document, document.positionAt(accOffsets[40] ?? 0))],
      ['inlay hints (whole file)', () => hints.provideInlayHints(document, whole)],
      ['code lenses', () => lenses.provideCodeLenses(document)],
      [
        'quick fixes',
        () => fixes.provideCodeActions(document, new vscode.Range(30, 0, 30, 0), noContext),
      ],
      ['diagnostics', () => diagnostics.update(document)],
      ['decorations', () => decorations.apply(editor)],
    ];
    void noToken;

    const worst: number[] = [];
    // Warm: the scan of this version is cached.
    for (const [name, work] of providers) worst.push(measure(`${name}, warm`, 30, work));

    // Cold: every run is the first call after an edit, so the document is scanned again.
    for (const [name, work] of providers) {
      const times: number[] = [];
      for (let i = 0; i < 15; i += 1) {
        await editor.edit((builder) => builder.insert(new vscode.Position(0, 0), ' '));
        const started = performance.now();
        work();
        times.push(performance.now() - started);
      }
      const p95 = percentile(times, 0.95);
      console.log(
        `      ${name}, cold after an edit: median ${percentile(times, 0.5).toFixed(2)} ms, p95 ${p95.toFixed(2)} ms, max ${Math.max(...times).toFixed(2)} ms`,
      );
      worst.push(p95);
    }
    await vscode.commands.executeCommand('workbench.action.files.revert');
    for (const p95 of worst)
      assert.ok(p95 < BUDGET_MS, `p95 ${p95.toFixed(2)} ms is over ${BUDGET_MS} ms`);
  });
});
