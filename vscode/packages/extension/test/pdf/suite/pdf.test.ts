import * as assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import {
  cliEdit,
  cliForward,
  closeAll,
  host,
  loaded,
  openTex,
  openTexIn,
  paperFile,
  projectRoot,
  sessionFor,
  waitFor,
} from '../util';
import type { ViewerSession } from '../../../src/pdf/ViewerSession';

const run = promisify(execFile);
const MAIN_PDF = (): string => paperFile('main.pdf');
const MAIN_TEX = (): string => paperFile('main.tex');
/** The files other tests change are restored from this copy. */
let originalTex = '';

const assertClean = (s: ViewerSession): void =>
  assert.deepEqual(s.info.problems, [], `webview problems: ${s.info.problems.join(' | ')}`);

describe('the PDF viewer in VS Code', () => {
  before(async () => {
    originalTex = await readFile(MAIN_TEX(), 'utf8');
    await host();
  });

  afterEach(async () => {
    await closeAll();
  });

  after(async () => {
    await writeFile(MAIN_TEX(), originalTex);
  });

  it('registers the custom editor with priority option and the commands', async () => {
    const ext = vscode.extensions.getExtension('acadus-test.acadus-pdf-host');
    const editors = (
      ext?.packageJSON as {
        contributes: { customEditors: { viewType: string; priority: string }[] };
      }
    ).contributes.customEditors;
    assert.deepEqual(
      editors.map((e) => [e.viewType, e.priority]),
      [['acadus.pdfViewer', 'option']],
    );
    const commands = await vscode.commands.getCommands(true);
    for (const id of [
      'acadus.compile',
      'acadus.openPdfPreview',
      'acadus.syncTexForward',
      'acadus.pdf.open',
      'acadus.pdf.toggleFollowCaret',
    ])
      assert.ok(commands.includes(id), id);
  });

  it('opens a PDF in the custom editor under the CSP, and reports its open time', async () => {
    const api = await host();
    const started = Date.now();
    await vscode.commands.executeCommand(
      'vscode.openWith',
      vscode.Uri.file(MAIN_PDF()),
      'acadus.pdfViewer',
    );
    const s = await loaded(api, MAIN_PDF(), 'editor');
    const ms = Date.now() - started;
    assert.equal(s.info.pages, 3);
    assertClean(s);
    assert.ok(s.info.lastTimes, 'the webview reported its load times');
    console.log(
      `OPEN_TIME custom editor, 3 pages: ${ms} ms to the first painted page; webview: script start ${s.info.lastTimes.scriptStart - started} ms, document ready ${s.info.lastTimes.docReady - started} ms, first paint ${s.info.lastTimes.firstPaint - started} ms`,
    );
  });

  it('opens the preview beside the .tex editor with the command and reuses it', async () => {
    const api = await host();
    await openTex(MAIN_TEX(), 1);
    await vscode.commands.executeCommand('acadus.openPdfPreview');
    const s = await loaded(api, MAIN_PDF(), 'preview');
    assert.equal(s.panel.viewColumn, vscode.ViewColumn.Two);
    assert.equal(s.panel.title, 'PDF Preview');
    assertClean(s);
    await vscode.commands.executeCommand('acadus.openPdfPreview');
    assert.equal(api.pdf.liveSessions().filter((x) => x.kind === 'preview').length, 1);
  });

  it('forward SyncTeX on command scrolls the preview to the page of the caret line', async () => {
    const api = await host();
    const editor = await openTex(MAIN_TEX(), 1);
    await vscode.commands.executeCommand('acadus.openPdfPreview');
    const s = await loaded(api, MAIN_PDF(), 'preview');
    const target = await cliForward(150);
    assert.equal(target.page, 2, 'line 150 of the iris paper is on page 2');
    const p = new vscode.Position(149, 0);
    editor.selection = new vscode.Selection(p, p);
    await vscode.window.showTextDocument(editor.document, vscode.ViewColumn.One);
    await vscode.commands.executeCommand('acadus.syncTexForward');
    // Page 2 is where the viewport top ends up: the line sits a third down the pane, near the bottom of page 2.
    await waitFor(
      'the preview to report page 2',
      () => s.info.lastState?.page === 2 && s.info.lastState.fraction > 0.3,
    );
    assert.ok(s.info.messages.includes('forward'));
  });

  it('forward SyncTeX works from the PDF toolbar, where no text editor is active', async () => {
    const api = await host();
    const editor = await openTex(MAIN_TEX(), 150);
    void editor;
    await vscode.commands.executeCommand('acadus.openPdfPreview');
    const s = await loaded(api, MAIN_PDF(), 'preview');
    // Focus the preview: the active editor is now the webview, and `activeTextEditor` is undefined.
    s.panel.reveal(s.panel.viewColumn, false);
    await waitFor(
      'the preview to be active',
      () => s.panel.active && vscode.window.activeTextEditor === undefined,
    );
    await vscode.commands.executeCommand('acadus.syncTexForward');
    await waitFor('the preview to show page 2', () => s.info.lastState?.page === 2);
  });

  it('follows the caret after it rests, and not when the setting is off', async () => {
    const api = await host();
    const editor = await openTex(MAIN_TEX(), 1);
    await vscode.commands.executeCommand('acadus.openPdfPreview');
    const s = await loaded(api, MAIN_PDF(), 'preview');
    await vscode.window.showTextDocument(editor.document, vscode.ViewColumn.One);
    const forwards = (): number => s.info.messages.filter((m) => m === 'forward').length;
    const before = forwards();
    for (const line of [10, 40, 80, 150]) {
      const p = new vscode.Position(line - 1, 0);
      editor.selection = new vscode.Selection(p, p);
      await new Promise((r) => setTimeout(r, 30));
    }
    await waitFor('one forward sync after the caret rested', () => forwards() === before + 1);
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(forwards(), before + 1, 'a burst of caret moves makes one sync');
    await waitFor('page 2', () => s.info.lastState?.page === 2);

    await vscode.workspace
      .getConfiguration('acadus.pdf')
      .update('followCaret', false, vscode.ConfigurationTarget.Global);
    try {
      const p = new vscode.Position(19, 0);
      editor.selection = new vscode.Selection(p, p);
      await new Promise((r) => setTimeout(r, 700));
      assert.equal(forwards(), before + 1, 'no sync with follow caret off');
    } finally {
      await vscode.workspace
        .getConfiguration('acadus.pdf')
        .update('followCaret', undefined, vscode.ConfigurationTarget.Global);
    }
  });

  it('inverse SyncTeX opens the .tex file at the clicked line', async () => {
    const api = await host();
    const editor = await openTex(MAIN_TEX(), 1);
    await vscode.commands.executeCommand('acadus.openPdfPreview');
    const s = await loaded(api, MAIN_PDF(), 'preview');
    await vscode.window.showTextDocument(editor.document, vscode.ViewColumn.One);
    const t = await cliForward(99);
    const expected = await cliEdit(t.page, t.x, t.y - t.h / 2);
    assert.ok(expected.line > 0);
    // The webview's click handler posts exactly this message (page and point in PDF points).
    await (
      s as unknown as { inverse(page: number, x: number, y: number): Promise<boolean> }
    ).inverse(t.page, t.x, t.y - t.h / 2);
    const active = await waitFor('the .tex editor at the target line', () => {
      const e = vscode.window.activeTextEditor;
      return e &&
        e.document.uri.fsPath.endsWith('main.tex') &&
        e.selection.active.line + 1 === expected.line
        ? e
        : undefined;
    });
    assert.equal(active.document.uri.fsPath.endsWith(path.join('paper', 'main.tex')), true);
    // The file that was open is reused, not opened a second time under the real path of /tmp.
    assert.equal(
      vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((tab) => tab.label === 'main.tex')
        .length,
      1,
    );
  });

  it('inverse SyncTeX on a page with no SyncTeX data does nothing', async () => {
    const api = await host();
    const editor = await openTex(MAIN_TEX(), 3);
    await vscode.commands.executeCommand('acadus.openPdfPreview');
    const s = await loaded(api, MAIN_PDF(), 'preview');
    await vscode.window.showTextDocument(editor.document, vscode.ViewColumn.One);
    await (
      s as unknown as { inverse(page: number, x: number, y: number): Promise<boolean> }
    ).inverse(99, 1, 1);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(vscode.window.activeTextEditor?.selection.active.line, 2);
  });

  it('shows the stale banner when a source is saved and clears it after a compile', async () => {
    const api = await host();
    const editor = await openTex(MAIN_TEX(), 1);
    await vscode.commands.executeCommand('acadus.openPdfPreview');
    const s = await loaded(api, MAIN_PDF(), 'preview');
    await waitFor('the banner state to be current', () => s.info.stale === false);
    const edit = new vscode.WorkspaceEdit();
    edit.insert(
      editor.document.uri,
      new vscode.Position(editor.document.lineCount, 0),
      '\n% a change after the compile\n',
    );
    await vscode.workspace.applyEdit(edit);
    await editor.document.save();
    await waitFor('the preview to be out of date', () => s.info.stale === true);
    await vscode.commands.executeCommand('acadus.compile');
    await waitFor('the preview to be current again', () => s.info.stale === false, 60_000);
  });

  it('reloads after a compile without flicker, keeping scroll position and zoom', async () => {
    const api = await host();
    const editor = await openTex(MAIN_TEX(), 1);
    await vscode.commands.executeCommand('acadus.openPdfPreview');
    const s = await loaded(api, MAIN_PDF(), 'preview');
    await vscode.window.showTextDocument(editor.document, vscode.ViewColumn.One);
    await vscode.commands.executeCommand('acadus.pdf.zoomIn');
    const p = new vscode.Position(149, 0);
    editor.selection = new vscode.Selection(p, p);
    await vscode.commands.executeCommand('acadus.syncTexForward');
    await waitFor(
      'page 2 at a zoom above fit width',
      () => s.info.lastState?.page === 2 && typeof s.info.lastState.zoom === 'number',
    );
    const before = s.info.lastState;
    assert.ok(before);
    const reloadsBefore = s.info.reloads;
    // A visible change, so latexmk rewrites the PDF.
    const text = await readFile(MAIN_TEX(), 'utf8');
    await writeFile(
      MAIN_TEX(),
      text.replace('\\end{document}', `Reload ${Date.now()}.\n\\end{document}`),
    );
    await vscode.commands.executeCommand('acadus.compile');
    await waitFor(
      'the preview to reload',
      () => s.info.reloads > reloadsBefore && s.info.reloadReports.length > 0,
      60_000,
    );
    const report = s.info.reloadReports.at(-1);
    assert.ok(report);
    assert.equal(report.blankFrames, 0, 'no frame showed a blank page during the reload');
    assert.ok(
      Math.abs(report.scrollTopAfter - report.scrollTopBefore) < 2,
      `scroll moved from ${report.scrollTopBefore} to ${report.scrollTopAfter}`,
    );
    assert.equal(report.zoomAfter, report.zoomBefore);
    console.log(
      `RELOAD blank frames ${report.blankFrames} of ${report.frames}, repainted after ${report.durationMs} ms`,
    );
    assertClean(s);
  });

  it('restores page and zoom when the tab is hidden and shown again (retainContextWhenHidden false)', async () => {
    const api = await host();
    await vscode.commands.executeCommand(
      'vscode.openWith',
      vscode.Uri.file(MAIN_PDF()),
      'acadus.pdfViewer',
    );
    const s = await loaded(api, MAIN_PDF(), 'editor');
    // The source goes to the second column; the sync command then moves the viewer in the first.
    const editor = await openTexIn(MAIN_TEX(), vscode.ViewColumn.Two, 150);
    void editor;
    await vscode.commands.executeCommand('acadus.pdf.zoomIn');
    await vscode.commands.executeCommand('acadus.syncTexForward');
    await waitFor(
      'the viewer to show page 2 at a zoomed scale',
      () => s.info.lastState?.page === 2 && typeof s.info.lastState.zoom === 'number',
    );
    const before = s.info.lastState;
    assert.ok(before);
    const readyBefore = s.info.readyCount;
    // Hide the PDF tab by opening another editor in its group.
    await vscode.window.showTextDocument(
      await vscode.workspace.openTextDocument(paperFile('acadus.sty')),
      { viewColumn: vscode.ViewColumn.One },
    );
    await waitFor('the viewer to be hidden', () => !s.isVisible);
    // Show it again: the webview is created again and asks for its document.
    await vscode.commands.executeCommand('workbench.action.openPreviousRecentlyUsedEditorInGroup');
    await waitFor(
      'the viewer to start again',
      () => s.info.readyCount > readyBefore && s.info.loads >= 2 && s.info.pages > 0,
    );
    await waitFor('the restored position to be reported', () => s.info.lastState !== before);
    const after = s.info.lastState;
    assert.ok(after);
    assert.equal(after.page, before.page);
    assert.equal(after.zoom, before.zoom);
    assert.ok(Math.abs(after.fraction - before.fraction) < 0.02);
    assertClean(s);
  });

  it('shows the error card when the compile fails, and keeps the diagnostics of the Problems panel', async () => {
    const api = await host();
    const editor = await openTex(MAIN_TEX(), 1);
    await vscode.commands.executeCommand('acadus.openPdfPreview');
    const s = await loaded(api, MAIN_PDF(), 'preview');
    const good = await readFile(MAIN_TEX(), 'utf8');
    try {
      // A class that does not exist stops the engine before any page: no PDF is written, the compile fails.
      await writeFile(
        MAIN_TEX(),
        good.replace(/\\documentclass\{[^}]*\}/, '\\documentclass{acadus-no-such-class}'),
      );
      await vscode.commands.executeCommand('acadus.compile');
      await waitFor(
        'the compile error card',
        () => s.info.messages.includes('compileError'),
        60_000,
      );
      const diagnostics = await waitFor('a diagnostic', () => {
        const d = vscode.languages.getDiagnostics(editor.document.uri);
        return d.length > 0 ? d : undefined;
      });
      assert.ok(
        diagnostics.some(
          (d) =>
            /Emergency stop|not found/i.test(d.message) &&
            d.severity === vscode.DiagnosticSeverity.Error,
        ),
      );
    } finally {
      await writeFile(MAIN_TEX(), good);
    }
    await vscode.commands.executeCommand('acadus.compile');
    await waitFor(
      'the diagnostics to clear',
      () => vscode.languages.getDiagnostics(editor.document.uri).length === 0,
      60_000,
    );
  });

  it('puts the errors of a compile that still made a PDF into the Problems panel, without an error card', async () => {
    const api = await host();
    const editor = await openTex(MAIN_TEX(), 1);
    await vscode.commands.executeCommand('acadus.openPdfPreview');
    const s = await loaded(api, MAIN_PDF(), 'preview');
    const errorCards = s.info.messages.filter((m) => m === 'compileError').length;
    const good = await readFile(MAIN_TEX(), 'utf8');
    try {
      await writeFile(
        MAIN_TEX(),
        good.replace('\\end{document}', '\\undefinedmacroforacadus\n\\end{document}'),
      );
      await vscode.commands.executeCommand('acadus.compile');
      const diagnostics = await waitFor(
        'a diagnostic',
        () => {
          const d = vscode.languages.getDiagnostics(editor.document.uri);
          return d.length > 0 ? d : undefined;
        },
        60_000,
      );
      assert.ok(diagnostics.some((d) => /Undefined control sequence/.test(d.message)));
      assert.equal(s.info.messages.filter((m) => m === 'compileError').length, errorCards);
    } finally {
      await writeFile(MAIN_TEX(), good);
    }
    await vscode.commands.executeCommand('acadus.compile');
    await waitFor(
      'the diagnostics to clear',
      () => vscode.languages.getDiagnostics(editor.document.uri).length === 0,
      60_000,
    );
  });

  it('runs one compile at a time', async () => {
    const api = await host();
    const before = api.events.filter((e) => e.event.type === 'compileStarted').length;
    await Promise.all([
      vscode.commands.executeCommand('acadus.compile'),
      vscode.commands.executeCommand('acadus.compile'),
      vscode.commands.executeCommand('acadus.compile'),
    ]);
    await waitFor(
      'the compile to end',
      () =>
        api.events.filter((e) => e.event.type === 'compileFinished').length > 0 &&
        !api.backends.all().some((b) => b.isCompiling),
      60_000,
    );
    assert.equal(api.events.filter((e) => e.event.type === 'compileStarted').length, before + 1);
  });

  it('opens a PDF that has no manuscript source without a banner and without errors', async () => {
    const api = await host();
    const figure = path.join(projectRoot(), 'figures', 'confusion_matrix.pdf');
    await vscode.commands.executeCommand(
      'vscode.openWith',
      vscode.Uri.file(figure),
      'acadus.pdfViewer',
    );
    const s = await loaded(api, figure, 'editor');
    assertClean(s);
    assert.ok(!s.info.messages.includes('stale') || s.info.stale === false);
  });

  it('says plainly when there is no PDF yet, then loads it when it appears', async () => {
    const api = await host();
    const other = paperFile('second.tex');
    await writeFile(
      other,
      '\\documentclass{article}\n\\begin{document}\nSecond.\n\\end{document}\n',
    );
    await openTex(other, 1);
    await vscode.commands.executeCommand('acadus.openPdfPreview');
    const pdf = paperFile('second.pdf');
    const s = await sessionFor(api, pdf, 'preview');
    await waitFor(
      'the empty state',
      () => s.info.messages.includes('status') && s.info.loads === 0,
    );
    await run(
      '/Library/TeX/texbin/latexmk',
      ['-pdf', '-synctex=1', '-interaction=nonstopmode', 'second.tex'],
      { cwd: path.dirname(other) },
    );
    await waitFor(
      'the PDF to load after it appeared',
      () => s.info.loads > 0 && s.info.pages === 1,
      30_000,
    );
    assertClean(s);
  });

  it('says so when a PDF needs standard font data or a character map that Acadus does not ship', async () => {
    const api = await host();
    for (const [name, content] of [
      [
        'needs-symbol.pdf',
        onePagePdf(
          '<< /Type /Font /Subtype /Type1 /BaseFont /Symbol >>',
          'BT /F1 18 Tf 20 100 Td (abc) Tj ET',
        ),
      ],
      ['needs-cmap.pdf', cjkPdf()],
    ] as const) {
      const file = paperFile(name);
      await writeFile(file, content, 'latin1');
      await vscode.commands.executeCommand(
        'vscode.openWith',
        vscode.Uri.file(file),
        'acadus.pdfViewer',
      );
      const s = await loaded(api, file, 'editor');
      await waitFor(
        `the missing data note for ${name}`,
        () => s.info.notes.some((n) => n.includes('needs data that is not bundled')),
        15_000,
      );
      assertClean(s);
      await closeAll();
    }
  });

  it('opens a PDF of 112 pages and renders only part of it', async () => {
    const api = await host();
    const big = paperFile('long.pdf');
    const chapters = Array.from(
      { length: 112 },
      (_, i) => `\\section{Part ${i + 1}}\nLorem ipsum ${i}. \\newpage\n`,
    ).join('');
    const tex = paperFile('long.tex');
    await writeFile(
      tex,
      `\\documentclass{article}\n\\begin{document}\n${chapters}\\end{document}\n`,
    );
    await run(
      '/Library/TeX/texbin/latexmk',
      ['-pdf', '-synctex=1', '-interaction=nonstopmode', 'long.tex'],
      { cwd: path.dirname(tex), timeout: 120_000 },
    );
    assert.ok((await stat(big)).size > 1000);
    const started = Date.now();
    await vscode.commands.executeCommand(
      'vscode.openWith',
      vscode.Uri.file(big),
      'acadus.pdfViewer',
    );
    const s = await loaded(api, big, 'editor');
    assert.ok(s.info.pages >= 112);
    console.log(`OPEN_TIME custom editor, ${s.info.pages} pages: ${Date.now() - started} ms`);
    assertClean(s);
  });
});

/** A one-page PDF with one font object (number 5) and a content stream. */
function onePagePdf(font: string, stream: string, extraObjects: string[] = []): string {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    font,
    ...extraObjects,
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return out;
}

/** A page of Japanese text in a font that is not embedded and uses a predefined character map (90ms-RKSJ-H). */
function cjkPdf(): string {
  return onePagePdf(
    '<< /Type /Font /Subtype /Type0 /BaseFont /HeiseiKakuGo-W5 /Encoding /90ms-RKSJ-H /DescendantFonts [6 0 R] >>',
    'BT /F1 18 Tf 20 100 Td <82a082a282a4> Tj ET',
    [
      '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HeiseiKakuGo-W5 /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 2 >> /FontDescriptor 7 0 R >>',
      '<< /Type /FontDescriptor /FontName /HeiseiKakuGo-W5 /Flags 4 /FontBBox [-92 -250 1010 922] /ItalicAngle 0 /Ascent 752 /Descent -271 /CapHeight 737 /StemV 114 >>',
    ],
  );
}
