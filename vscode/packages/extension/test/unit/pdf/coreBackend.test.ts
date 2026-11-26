import { describe, expect, it } from 'vitest';
import { LaTeXPdfViewStateServiceKey, registerLatexServices } from '@acadus/core';
import { createTestWorkspace, sourceResources, type TestPlatform } from '@acadus/core/testing';
import { CoreLatexBackend, outcomeOf, outcomeOfEvent } from '../../../src/pdf/CoreLatexBackend';
import type { PdfBackendEvent } from '../../../src/pdf/PdfBackend';

const ROOT = '/project';
const MAIN =
  '\\documentclass{article}\n\\usepackage{acadus}\n\\begin{document}\n\\input{sections/intro}\n\\end{document}\n';
const VIEW = 'SyncTeX result begin\nPage:2\nx:100.5\ny:200.25\nH:9\nW:50\nSyncTeX result end\n';

function setup(files: Record<string, string> = {}) {
  const { workspace, platform } = createTestWorkspace({
    root: ROOT,
    files: {
      [`${ROOT}/paper/main.tex`]: MAIN,
      [`${ROOT}/paper/sections/intro.tex`]: 'Intro.\n',
      ...files,
    },
    platform: { resources: sourceResources() },
    registrations: [registerLatexServices],
  });
  const backend = new CoreLatexBackend(workspace);
  return { workspace, platform, backend };
}

/** latexmk answers its version probe and writes the PDF when it succeeds. */
function fakeLatexmk(
  platform: TestPlatform,
  response: { exitCode?: number; stdout?: string; stderr?: string } = {
    stdout: 'Output written on main.pdf (1 page)',
  },
): void {
  platform.process
    .when(['latexmk', '--version'], {
      stdout: 'Latexmk, John Collins, 25 Feb. 2025. Version 4.86\n',
    })
    .when(['latexmk', '**'], async () => {
      if (response.exitCode === undefined || response.exitCode === 0)
        await platform.fs.writeFile(`${ROOT}/paper/main.pdf`, 'pdf');
      return response;
    });
}

describe('CoreLatexBackend over C3 services', () => {
  it('finds the root document and the root of a chapter', async () => {
    const { backend } = setup();
    expect(await backend.rootDocument()).toBe(`${ROOT}/paper/main.tex`);
    expect(await backend.findRoot(`${ROOT}/paper/sections/intro.tex`)).toBe(
      `${ROOT}/paper/main.tex`,
    );
  });

  it('knows the PDF of the root document, and no root for another PDF', async () => {
    const { backend } = setup();
    expect(await backend.rootForPdf(`${ROOT}/paper/main.pdf`)).toBe(`${ROOT}/paper/main.tex`);
    expect(await backend.rootForPdf(`${ROOT}/figures/plot.pdf`)).toBeUndefined();
  });

  it('compares PDF paths by real path, so /private/tmp and /tmp name one file', async () => {
    const { backend, platform } = setup({ [`${ROOT}/paper/main.pdf`]: 'pdf' });
    // A symbolic link standing in for macOS /tmp -> /private/tmp.
    (platform.fs as unknown as { symlink(target: string, link: string): void }).symlink(
      `${ROOT}/paper/main.pdf`,
      '/alias/main.pdf',
    );
    expect(await backend.rootForPdf('/alias/main.pdf')).toBe(`${ROOT}/paper/main.tex`);
  });

  it('is current only after a compile, and out of date again after a source changes', async () => {
    const { backend, platform } = setup();
    fakeLatexmk(platform);
    const pdf = `${ROOT}/paper/main.pdf`;
    expect(await backend.isPdfCurrent(pdf)).toBe(false);
    const run = await backend.compile();
    expect(run.busy).toBe(false);
    expect(await backend.isPdfCurrent(pdf)).toBe(true);
    await platform.fs.writeFile(`${ROOT}/paper/sections/intro.tex`, 'Intro changed.\n');
    expect(await backend.isPdfCurrent(pdf)).toBe(false);
  });

  it('writes .acadus/latex-state.json on a compile, as the plugin does', async () => {
    const { backend, platform } = setup();
    fakeLatexmk(platform);
    await backend.compile();
    const state = JSON.parse(await platform.fs.readText(`${ROOT}/.acadus/latex-state.json`)) as {
      compile_inputs_hash: string;
      pdf_path: string;
    };
    expect(state.compile_inputs_hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(state.pdf_path).toBe('paper/main.pdf');
  });

  it('answers current for a PDF that is not the manuscript PDF', async () => {
    const { backend } = setup();
    expect(await backend.isPdfCurrent(`${ROOT}/figures/plot.pdf`)).toBe(true);
  });

  it('compiles and reports the outcome', async () => {
    const { backend, platform } = setup();
    fakeLatexmk(platform);
    const run = await backend.compile();
    if (run.busy) throw new Error('busy');
    expect(run.outcome.success).toBe(true);
    expect(run.pdfPath).toBe(`${ROOT}/paper/main.pdf`);
    expect(run.rootFile).toBe(`${ROOT}/paper/main.tex`);
  });

  it('is busy while a compile runs, then free again (single flight)', async () => {
    const { backend, platform } = setup();
    platform.process
      .when(['latexmk', '--version'], { stdout: 'Latexmk 4.86\n' })
      .when(['latexmk', '**'], { stdout: 'Output written on main.pdf', delayMs: 40 });
    const first = backend.compile();
    expect(backend.isCompiling).toBe(true);
    expect(await backend.compile()).toEqual({ busy: true });
    await first;
    expect(backend.isCompiling).toBe(false);
  });

  it('forwards bus events: started, state changed, finished', async () => {
    const { backend, platform } = setup();
    fakeLatexmk(platform);
    const seen: PdfBackendEvent[] = [];
    const sub = backend.onEvent((e) => seen.push(e));
    await backend.compile();
    expect(seen.map((e) => e.type)).toEqual([
      'compileStarted',
      'pdfStateChanged',
      'compileFinished',
    ]);
    const finished = seen.find((e) => e.type === 'compileFinished');
    expect(finished && finished.type === 'compileFinished' && finished.success).toBe(true);
    sub.dispose();
    await backend.compile();
    expect(seen).toHaveLength(3);
  });

  it('tells the viewer to re-check the banner when propagation completed', () => {
    const { backend, platform } = setup();
    const seen: PdfBackendEvent[] = [];
    backend.onEvent((e) => seen.push(e));
    platform.events.emit('propagationCompleted');
    expect(seen).toEqual([{ type: 'pdfStateChanged' }]);
  });

  it('turns a failed compile into a failure outcome with the summary and a failure event', async () => {
    const { backend, platform } = setup();
    platform.process
      .when(['latexmk', '--version'], { stdout: 'Latexmk 4.86\n' })
      .when(['latexmk', '**'], {
        exitCode: 12,
        stdout: '! Undefined control sequence.\nl.7 \\foo\n',
        stderr: 'Latexmk: Errors',
      });
    const seen: PdfBackendEvent[] = [];
    backend.onEvent((e) => seen.push(e));
    const run = await backend.compile();
    if (run.busy) throw new Error('busy');
    expect(run.outcome.success).toBe(false);
    expect(run.outcome.summary).toContain('Undefined control sequence');
    const finished = seen.find((e) => e.type === 'compileFinished');
    expect(finished && finished.type === 'compileFinished' && finished.outcome.success).toBe(false);
  });

  it('forward and inverse lookups go through synctex', async () => {
    const { backend, platform } = setup({ [`${ROOT}/paper/main.pdf`]: 'pdf' });
    platform.process
      .when(['synctex', 'view', '**'], { stdout: VIEW })
      .when(['synctex', 'edit', '**'], {
        stdout: 'Input:./sections/intro.tex\nLine:1\nColumn:-1\n',
      });
    expect(
      await backend.forward(`${ROOT}/paper/sections/intro.tex`, 1, `${ROOT}/paper/main.pdf`),
    ).toMatchObject({ page: 2, x: 100.5, y: 200.25, height: 9 });
    expect(await backend.inverse(2, 100, 200, `${ROOT}/paper/main.pdf`)).toEqual({
      filePath: `${ROOT}/paper/sections/intro.tex`,
      line: 1,
      column: -1,
    });
  });

  it('passes the width of the box on, for the forward band, and leaves it out when synctex printed none', async () => {
    const { backend, platform } = setup({ [`${ROOT}/paper/main.pdf`]: 'pdf' });
    platform.process.when(['synctex', 'view', '**'], { stdout: VIEW });
    const withWidth = await backend.forward(`${ROOT}/paper/main.tex`, 1, `${ROOT}/paper/main.pdf`);
    expect(withWidth).toEqual({ page: 2, x: 100.5, y: 200.25, height: 9, width: 50 });
    const other = setup({ [`${ROOT}/paper/main.pdf`]: 'pdf' });
    other.platform.process.when(['synctex', 'view', '**'], { stdout: 'Page:1\nx:1\ny:2\nH:3\n' });
    const without = await other.backend.forward(
      `${ROOT}/paper/main.tex`,
      1,
      `${ROOT}/paper/main.pdf`,
    );
    expect(without).toEqual({ page: 1, x: 1, y: 2, height: 3 });
    expect(without && 'width' in without).toBe(false);
  });

  it('treats a missing synctex as not available, without an error', async () => {
    const { backend } = setup();
    expect(await backend.isSyncTexAvailable()).toBe(false);
    expect(
      await backend.forward(`${ROOT}/paper/main.tex`, 1, `${ROOT}/paper/main.pdf`),
    ).toBeUndefined();
  });

  it("mirrors the last view into core's view state service", () => {
    const { backend, workspace } = setup();
    backend.recordView(`${ROOT}/paper/main.pdf`, 3, 120.5);
    expect(workspace.get(LaTeXPdfViewStateServiceKey).lastKnown(`${ROOT}/paper/main.pdf`)).toEqual({
      page: 3,
      yPt: 120.5,
    });
  });
});

describe('outcome mapping', () => {
  const base = { exitCode: 12, logEntries: [], stdout: '', stderr: '', durationMs: 1 };

  it('counts errors, names the first one and resolves diagnostics against the project', () => {
    const result = {
      ...base,
      stdout: 'Output written on main.pdf',
      logEntries: [
        { severity: 'ERROR', message: 'Undefined control sequence.', line: 7 },
        { severity: 'ERROR', message: 'Missing $ inserted.', line: 9 },
        { severity: 'WARNING', message: 'Overfull', line: 3 },
      ],
      diagnostics: [
        {
          severity: 'error' as const,
          message: 'Undefined control sequence.',
          file: 'paper/main.tex',
          line: 7,
        },
      ],
    };
    const o = outcomeOf(result as never, ROOT);
    expect(o).toMatchObject({
      success: true,
      errorCount: 2,
      firstError: 'Line 7: Undefined control sequence.',
    });
    expect(o.diagnostics).toEqual([
      {
        file: `${ROOT}/paper/main.tex`,
        line: 7,
        severity: 'error',
        message: 'Undefined control sequence.',
      },
    ]);
  });

  it('marks a bibliography failure as not successful even with a PDF', () => {
    const o = outcomeOf(
      {
        ...base,
        exitCode: 0,
        stdout: 'Output written on',
        bibliographyFailure: 'biber failed',
      },
      ROOT,
    );
    expect(o.success).toBe(false);
    expect(o.pdfProduced).toBe(true);
  });

  it('reads the first error from the failure log of an event', () => {
    const o = outcomeOfEvent({
      success: false,
      pdfPath: null,
      log: 'Errors:\nLine 12: Undefined control sequence.\n\n--- stdout ---\nx\n',
    });
    expect(o).toMatchObject({
      success: false,
      summary: 'Line 12: Undefined control sequence.',
      errorCount: 1,
    });
    expect(outcomeOfEvent({ success: false, log: 'nothing useful' }).summary).toBe(
      'LaTeX did not produce a PDF; open the log for details.',
    );
    expect(outcomeOfEvent({ success: true, pdfPath: '/p.pdf' })).toMatchObject({
      success: true,
      summary: '',
    });
  });
});
