import * as assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import { RecordingWindow, getExtension, waitFor } from './util';

const run = promisify(execFile);

/** A folder whose manuscript has an undefined control sequence on line 4. Needs latexmk on the PATH. */
describe('Compile Manuscript', () => {
  let window: RecordingWindow;
  let main: vscode.Uri;
  let restore: { dispose(): void } | undefined;

  before(async function () {
    try {
      await run('latexmk', ['-v']);
    } catch {
      return this.skip();
    }
    const extension = getExtension();
    await waitFor(() => extension.isActive, 30_000);
    await extension.exports.shell.workspaces.ready;
    window = new RecordingWindow();
    restore = extension.exports.shell.platform.window.substitute(window);
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder);
    main = vscode.Uri.joinPath(folder.uri, 'main.tex');
  });

  after(() => restore?.dispose());

  const diagnostics = () =>
    vscode.languages.getDiagnostics(main).filter((d) => d.source === 'Acadus LaTeX');

  it('puts the error with its line in the Problems panel and reports the result', async function () {
    this.timeout(120_000);
    await vscode.commands.executeCommand('acadus.compile');
    await waitFor(() => diagnostics().length > 0, 10_000);
    const [error] = diagnostics();
    assert.ok(error);
    assert.equal(error.severity, vscode.DiagnosticSeverity.Error);
    assert.match(error.message, /Undefined control sequence/);
    assert.equal(error.range.start.line, 3, 'the error is on line 4 of the file');
    await waitFor(() => window.texts().some((t) => /^LaTeX compil/.test(t)), 10_000);
    const notice = window.messages.find((m) => /^LaTeX compil/.test(m.message));
    assert.ok(notice);
    assert.ok(['warning', 'error'].includes(notice.severity));
    assert.match(notice.detail ?? notice.message, /Line 4|Undefined control sequence/);
    assert.ok(window.progress.some((p) => p.title === 'Compiling LaTeX manuscript'));
  });

  it('reports success and keeps the diagnostics of the last compile only', async function () {
    this.timeout(120_000);
    await writeFile(
      main.fsPath,
      '\\documentclass{article}\n\\begin{document}\nAll good now.\n\\end{document}\n',
    );
    window.messages.length = 0;
    await vscode.commands.executeCommand('acadus.compile');
    await waitFor(() => diagnostics().length === 0, 10_000);
    await waitFor(() => window.texts().some((t) => /^LaTeX compil/.test(t)), 10_000);
    const notice = window.messages.find((m) => /^LaTeX compil/.test(m.message));
    assert.equal(notice?.message, 'LaTeX compiled successfully');
    assert.deepEqual(
      notice.buttons.map((b) => b.title),
      ['Open PDF'],
    );
  });

  it('shows Show log for a compile that fails and opens the log of TeX', async function () {
    this.timeout(120_000);
    // A document class that does not exist stops TeX before it writes a PDF.
    await writeFile(
      main.fsPath,
      '\\documentclass{acadus-no-such-class}\n\\begin{document}\nx\n\\end{document}\n',
    );
    window.messages.length = 0;
    window.answer = (request) =>
      request.buttons.some((b) => b.title === 'Show log') ? 'Show log' : undefined;
    try {
      await vscode.commands.executeCommand('acadus.compile');
      await waitFor(() => window.messages.some((m) => /^LaTeX compil/.test(m.message)), 20_000);
      const notice = window.messages.find((m) => /^LaTeX compil/.test(m.message));
      assert.ok(notice);
      assert.equal(notice.severity, 'error');
      assert.match(notice.message, /^LaTeX compilation failed\. .*acadus-no-such-class/);
      assert.ok(
        notice.buttons.some((b) => b.title === 'Show log'),
        JSON.stringify(notice.buttons),
      );
      await waitFor(
        () => vscode.window.activeTextEditor?.document.fileName.endsWith('main.log') === true,
        10_000,
      );
      assert.match(
        vscode.window.activeTextEditor?.document.getText() ?? '',
        /acadus-no-such-class/,
      );
    } finally {
      window.answer = () => undefined;
    }
  });
});
