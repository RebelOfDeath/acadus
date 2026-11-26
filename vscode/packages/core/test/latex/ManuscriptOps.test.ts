import { describe, expect, it } from 'vitest';
import { CancellationTokenSource, operation, ToolError } from '../../src/contracts';
import { bindFigure, compileManuscript, LaTeXPdfSyncServiceKey } from '../../src/latex';
import type { FakeResponse } from '../../src/testing';
import { LATEXMK_VERSION, PDF_WRITTEN } from './compileHelpers';
import { figureArtifact, producer, propagationFixture, valueArtifact } from '../propagation/fakes';

const TEX = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\begin{figure}',
  '  \\includegraphics[width=\\linewidth]{figures/loss.pdf}',
  '\\end{figure}',
  '\\includegraphics{b.pdf}',
  '\\end{document}',
  '',
].join('\n');

const setup = (tex = TEX) =>
  propagationFixture({ 'paper/main.tex': tex, 'notes.md': '\\includegraphics{x}' }, [
    producer('p', 's.py', [
      figureArtifact('fig_loss', 'figures/loss.pdf'),
      valueArtifact('acc', 'm.json', '$.a'),
    ]),
  ]);

const failure = async (run: () => Promise<unknown>): Promise<string> => {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(ToolError);
    return (error as Error).message;
  }
  throw new Error('expected a ToolError');
};

describe('bindFigure (AGT-44)', () => {
  it('inserts the comment above the line with the same indentation, saves, and rebuilds the graph', async () => {
    const f = setup();
    const rebuilds = f.graph.rebuilds;
    const result = await bindFigure(f.workspace, 'paper/main.tex', 4, 'fig_loss');
    expect(result).toEqual({ artifactId: 'fig_loss', manuscriptPath: 'paper/main.tex', line: 4 });
    const lines = (await f.read('paper/main.tex')).split('\n');
    expect(lines[3]).toBe('  % acadus:figure id=fig_loss');
    expect(lines[4]).toBe('  \\includegraphics[width=\\linewidth]{figures/loss.pdf}');
    expect(f.graph.rebuilds).toBe(rebuilds + 1);
    expect(f.platform.documents.edits.at(-1)!.options).toMatchObject({
      save: true,
      label: 'Acadus: Bind Figure',
    });
    // The parser sees the new binding.
    expect(f.graph.bindingsForArtifact('fig_loss')).toHaveLength(1);
  });

  it('a second call on the same line errors with "already bound"', async () => {
    const f = setup();
    await bindFigure(f.workspace, 'paper/main.tex', 4, 'fig_loss');
    expect(await failure(() => bindFigure(f.workspace, 'paper/main.tex', 5, 'fig_loss'))).toBe(
      "Line 5 of 'paper/main.tex' is already bound: " + '  % acadus:figure id=fig_loss',
    );
  });

  it('uses tabs for indentation and works at the first line and the last line', async () => {
    const f = setup('\\includegraphics{a.pdf}\n\t\\includegraphics{b.pdf}');
    await bindFigure(f.workspace, 'paper/main.tex', 2, 'fig_loss');
    expect(await f.read('paper/main.tex')).toBe(
      '\\includegraphics{a.pdf}\n\t% acadus:figure id=fig_loss\n\t\\includegraphics{b.pdf}',
    );
    await bindFigure(f.workspace, 'paper/main.tex', 1, 'fig_loss');
    expect(
      (await f.read('paper/main.tex')).startsWith(
        '% acadus:figure id=fig_loss\n\\includegraphics{a.pdf}',
      ),
    ).toBe(true);
  });

  it('keeps CRLF line endings of the file', async () => {
    const f = setup(TEX.replaceAll('\n', '\r\n'));
    await bindFigure(f.workspace, 'paper/main.tex', 6, 'fig_loss');
    const text = await f.read('paper/main.tex');
    expect(text).toContain('% acadus:figure id=fig_loss\r\n\\includegraphics{b.pdf}');
    expect(text.replaceAll('\r\n', '').includes('\n')).toBe(false);
  });

  it('edits the open editor document when the file is open', async () => {
    const f = setup();
    await f.platform.documents.open(f.abs('paper/main.tex'));
    await bindFigure(f.workspace, 'paper/main.tex', 6, 'fig_loss');
    expect(await f.platform.documents.readText(f.abs('paper/main.tex'))).toContain(
      '% acadus:figure id=fig_loss\n\\includegraphics{b.pdf}',
    );
    expect(await f.platform.documents.isDirty(f.abs('paper/main.tex'))).toBe(false);
  });

  it('refuses with the Kotlin messages', async () => {
    const f = setup();
    expect(await failure(() => bindFigure(f.workspace, 'paper/main.tex', 4, 'nope'))).toBe(
      "Unknown artifact 'nope'. acadus_list_artifacts lists the declared artifacts.",
    );
    expect(await failure(() => bindFigure(f.workspace, 'paper/main.tex', 4, 'acc'))).toBe(
      "'acc' is a value artifact; bind it by writing \\acadusvalue{acc} in the text.",
    );
    expect(await failure(() => bindFigure(f.workspace, 'notes.md', 1, 'fig_loss'))).toBe(
      "'notes.md' is not an existing .tex file.",
    );
    expect(await failure(() => bindFigure(f.workspace, 'paper/missing.tex', 1, 'fig_loss'))).toBe(
      "'paper/missing.tex' is not an existing .tex file.",
    );
    expect(await failure(() => bindFigure(f.workspace, 'paper', 1, 'fig_loss'))).toBe(
      "'paper' is not an existing .tex file.",
    );
    expect(await failure(() => bindFigure(f.workspace, 'paper/main.tex', 99, 'fig_loss'))).toBe(
      "Line 99 is outside 'paper/main.tex' (1 to 8).",
    );
    expect(await failure(() => bindFigure(f.workspace, 'paper/main.tex', 0, 'fig_loss'))).toBe(
      "Line 0 is outside 'paper/main.tex' (1 to 8).",
    );
    expect(await failure(() => bindFigure(f.workspace, 'paper/main.tex', 2, 'fig_loss'))).toBe(
      "Line 2 of 'paper/main.tex' has no \\includegraphics to bind.",
    );
    expect(await f.read('paper/main.tex')).toBe(TEX);
  });

  it('refuses a path outside the project', async () => {
    const f = setup();
    await f.platform.fs.writeFile('/outside.tex', '\\includegraphics{x}');
    expect(await failure(() => bindFigure(f.workspace, '../outside.tex', 1, 'fig_loss'))).toBe(
      "'../outside.tex' is not an existing .tex file.",
    );
  });

  it('only the lower-case extension .tex counts, as in Kotlin', async () => {
    const f = propagationFixture({ 'paper/MAIN.TEX': '\\includegraphics{a}' }, [
      producer('p', 's.py', [figureArtifact('fig_loss', 'a.pdf')]),
    ]);
    expect(await failure(() => bindFigure(f.workspace, 'paper/MAIN.TEX', 1, 'fig_loss'))).toBe(
      "'paper/MAIN.TEX' is not an existing .tex file.",
    );
  });

  it('a path with spaces and unicode works', async () => {
    const f = propagationFixture({ 'my paper/ü.tex': '\\includegraphics{a}' }, [
      producer('p', 's.py', [figureArtifact('fig_loss', 'a.pdf')]),
    ]);
    expect((await bindFigure(f.workspace, 'my paper/ü.tex', 1, 'fig_loss')).manuscriptPath).toBe(
      'my paper/ü.tex',
    );
  });
});

describe('compileManuscript (AGT-44, XC-42)', () => {
  const ready = (respond: () => FakeResponse | Promise<FakeResponse>) => {
    const f = setup('\\documentclass{article}\n\\begin{document}\nx\n\\end{document}\n');
    f.platform.process.when(['latexmk', '--version'], { stdout: `${LATEXMK_VERSION}\n` }).when(
      () => true,
      async () => {
        const response = await respond();
        if (!response.exitCode) await f.platform.fs.writeFile('/project/paper/main.pdf', 'pdf');
        return response;
      },
    );
    return f;
  };

  it('reports success with the root document, the PDF path and no output tail', async () => {
    const f = ready(() => ({ stdout: PDF_WRITTEN }));
    expect(await compileManuscript(f.workspace)).toEqual({
      success: true,
      exitCode: 0,
      durationMs: expect.any(Number) as number,
      rootDocument: 'paper/main.tex',
      pdfPath: 'paper/main.pdf',
      errors: [],
      warnings: [],
      warningCount: 0,
      outputTail: '',
      timedOut: false,
      cancelled: false,
    });
  });

  it('records the compile, so the PDF counts as current afterwards', async () => {
    const f = ready(() => ({ stdout: PDF_WRITTEN }));
    await compileManuscript(f.workspace);
    expect(await f.workspace.get(LaTeXPdfSyncServiceKey).isPdfCurrent()).toBe(true);
  });

  it('lists errors with their file and line, at most 30 warnings with the full count, and no tail when an error explains it', async () => {
    const log = [
      '(./main.tex',
      '! Undefined control sequence.',
      'l.3 \\x',
      ...Array.from(
        { length: 40 },
        (_, i) => `Overfull \\hbox (${i}pt too wide) in paragraph at lines ${i + 10}--${i + 11}`,
      ),
      ')',
    ].join('\n');
    const f = ready(() => ({ exitCode: 12, stdout: 'out' }));
    await f.platform.fs.writeFile('/project/paper/main.log', log);
    const report = await compileManuscript(f.workspace);
    expect(report.success).toBe(false);
    expect(report.errors).toEqual([
      { message: 'Undefined control sequence.', file: 'paper/main.tex', line: 3 },
    ]);
    expect(report.warnings).toHaveLength(30);
    expect(report.warningCount).toBe(40);
    expect(report.outputTail).toBe('');
  });

  it('gives the tail of the output (3000 characters) when it failed and no error was parsed', async () => {
    const f = ready(() => ({ exitCode: 1, stdout: 'x'.repeat(5000), stderr: 'the end' }));
    const report = await compileManuscript(f.workspace);
    expect(report.success).toBe(false);
    expect(report.outputTail).toHaveLength(3000);
    expect(report.outputTail.endsWith('the end')).toBe(true);
  });

  it('errors without a root document, with the Kotlin text', async () => {
    const none = propagationFixture({ 'a.tex': 'x' }, []);
    expect(await failure(() => compileManuscript(none.workspace))).toBe(
      "No LaTeX root document found (a .tex file with \\documentclass, or a '% !TEX root=' comment).",
    );
  });

  it('errors while another compile runs, and the first compile still finishes', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let started: () => void = () => undefined;
    const running = new Promise<void>((resolve) => (started = resolve));
    const f = ready(async () => {
      started();
      await gate;
      return { stdout: PDF_WRITTEN };
    });
    const first = compileManuscript(f.workspace);
    await running;
    expect(await failure(() => compileManuscript(f.workspace))).toBe(
      'A compile is already running; call acadus_compile_manuscript again once it finishes.',
    );
    release();
    expect((await first).success).toBe(true);
  });

  it('reports a cancelled compile and a timeout in their own fields', async () => {
    const f = ready(() => ({ hang: true }));
    const source = new CancellationTokenSource();
    const running = compileManuscript(f.workspace, operation({ token: source.token }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    source.cancel();
    const report = await running;
    expect(report).toMatchObject({ success: false, cancelled: true, timedOut: false });
  });
});
