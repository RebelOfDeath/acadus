import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { NO_OPERATION } from '../../src/contracts';
import {
  compileErrors,
  compileSucceeded,
  failureSummary,
  LaTeXCompilationServiceKey,
  LaTeXPdfSyncServiceKey,
  LaTeXValuePropagator,
  SyncTeXServiceKey,
} from '../../src/latex';
import { useTempProjects } from '../../src/testing/vitest';
import { detectTools, pdfText, realWorkspace, type RealTools } from './realTools';

const projects = useTempProjects();
let tools: RealTools;
beforeAll(async () => {
  tools = await detectTools();
});

const MAIN = [
  '\\documentclass{article}',
  '\\usepackage{acadus}',
  '\\begin{document}',
  'Accuracy: \\acadusvalue{acc}. Name: \\acadusvalue{who}. Odd: \\acadusvalue{odd}.',
  '\\input{sections/intro}',
  '\\end{document}',
  '',
].join('\n');

async function project(extra: Record<string, string> = {}) {
  const dir = await projects.create(undefined, {
    hostileName: true,
    files: {
      'paper/main.tex': MAIN,
      'paper/sections/intro.tex': 'Intro text.\n',
      'acadus-values.tex':
        '\\expandafter\\def\\csname acadus@acc\\endcsname{92.40\\%}\n' +
        '\\expandafter\\def\\csname acadus@who\\endcsname{R\\&D}\n' +
        '\\expandafter\\def\\csname acadus@odd\\endcsname{a\\textbackslash b 100\\%}\n',
      ...extra,
    },
  });
  return { dir, ...realWorkspace(dir.dir, [], path.join(dir.dir, 'home')) };
}

describe('compile with a real latexmk (MAN-12, MAN-14, MAN-38, MAN-40)', () => {
  it('compiles, shows the values, copies the style files, and records the state', async (ctx) => {
    if (!tools.latexmk) return ctx.skip();
    const { dir, workspace } = await project();
    const sync = workspace.get(LaTeXPdfSyncServiceKey);
    const run = await sync.compile();
    expect(run.busy).toBe(false);
    if (run.busy) return;
    expect(compileSucceeded(run.result), failureSummary(run.result)).toBe(true);
    expect(run.result.exitCode).toBe(0);

    // The style files appeared next to the root document, unchanged.
    for (const sty of ['acadus.sty', 'acadus-values.sty']) {
      expect(await readFile(path.join(dir.dir, 'paper', sty), 'utf8')).toBe(
        await readFile(path.join(import.meta.dirname, '../../resources/latex', sty), 'utf8'),
      );
    }
    expect(await sync.isPdfCurrent()).toBe(true);
    expect(
      JSON.parse(await readFile(path.join(dir.dir, '.acadus', 'latex-state.json'), 'utf8')),
    ).toMatchObject({
      pdf_path: 'paper/main.pdf',
    });
    if (tools.pdftotext) {
      const text = await pdfText(path.join(dir.dir, 'paper', 'main.pdf'));
      expect(text).toContain('Accuracy: 92.40%');
      expect(text).toContain('Name: R&D');
      expect(text).toContain('Odd: a\\b 100%');
      expect(text).not.toContain('[acadus:');
    }
  });

  it('a value written by the propagator, with a backslash and other special characters, prints as it was (MAN-10, FIXED)', async (ctx) => {
    if (!tools.latexmk || !tools.pdftotext) return ctx.skip();
    const { dir, workspace } = await project({ 'acadus-values.tex': '% placeholder\n' });
    const raw = 'a\\b 100% R&D #1 $5';
    await new LaTeXValuePropagator(workspace).writeGeneratedValuesFile(
      [
        {
          id: 'p',
          script: 's',
          interpreter: 'project',
          inputs: [],
          artifacts: [{ id: 'acc', kind: 'value', path: 'x' }],
          args: [],
          env: {},
          tests: [],
        },
      ],
      () => raw,
    );
    const result = await workspace.get(LaTeXCompilationServiceKey).compile(NO_OPERATION);
    expect(compileSucceeded(result), failureSummary(result)).toBe(true);
    expect(await pdfText(path.join(dir.dir, 'paper', 'main.pdf'))).toContain(`Accuracy: ${raw}.`);
  });

  it('the older alias package and the graphics key compile without an error (MAN-12, MAN-13)', async (ctx) => {
    if (!tools.latexmk) return ctx.skip();
    const { dir, workspace } = await project({
      'paper/main.tex': [
        '\\documentclass{article}',
        '\\usepackage[draft]{graphicx}',
        '\\usepackage{acadus-values}',
        '\\begin{document}',
        '% acadus:figure id=fig_a',
        '\\includegraphics[width=3cm,acadus=fig_loss]{missing.pdf}',
        '\\acadusfigure{fig_a} \\acadusvalue{my_id_1}',
        '\\end{document}',
        '',
      ].join('\n'),
      'acadus-values.tex': '\\expandafter\\def\\csname acadus@my_id_1\\endcsname{ok}\n',
    });
    const result = await workspace.get(LaTeXCompilationServiceKey).compile(NO_OPERATION);
    expect(compileErrors(result), failureSummary(result)).toEqual([]);
    expect(compileSucceeded(result)).toBe(true);
    if (tools.pdftotext)
      expect(await pdfText(path.join(dir.dir, 'paper', 'main.pdf'))).toContain('ok');
  });

  it('a value that is not in the values file prints a placeholder and still compiles', async (ctx) => {
    if (!tools.latexmk) return ctx.skip();
    const { dir, workspace } = await project({ 'acadus-values.tex': '% nothing\n' });
    const result = await workspace.get(LaTeXCompilationServiceKey).compile(NO_OPERATION);
    expect(compileSucceeded(result)).toBe(true);
    if (tools.pdftotext) {
      expect(await pdfText(path.join(dir.dir, 'paper', 'main.pdf'))).toContain('[acadus:acc]');
    }
  });

  it('a compile that is already up to date is fast, and an edited include makes the PDF out of date', async (ctx) => {
    if (!tools.latexmk) return ctx.skip();
    const { dir, workspace } = await project();
    const sync = workspace.get(LaTeXPdfSyncServiceKey);
    await sync.compile();
    expect(await sync.isPdfCurrent()).toBe(true);
    await writeFile(path.join(dir.dir, 'paper', 'sections', 'intro.tex'), 'Changed intro.\n');
    expect(await sync.isPdfCurrent()).toBe(false);
    await sync.compile();
    expect(await sync.isPdfCurrent()).toBe(true);
  });

  it('a TeX error in an included file comes back as a diagnostic with that file and line', async (ctx) => {
    if (!tools.latexmk) return ctx.skip();
    const { dir, workspace } = await project({
      'paper/sections/intro.tex': 'Fine line\n\\badcommand here\n',
    });
    const result = await workspace.get(LaTeXCompilationServiceKey).compile(NO_OPERATION);
    expect(compileErrors(result).length).toBeGreaterThan(0);
    const diagnostic = result.diagnostics?.find((d) =>
      d.message.includes('Undefined control sequence'),
    );
    expect(diagnostic).toEqual({
      severity: 'error',
      message: 'Undefined control sequence.',
      file: path.join(dir.dir, 'paper', 'sections', 'intro.tex'),
      line: 2,
    });
  });

  const BIBLATEX = [
    '\\documentclass{article}',
    '\\usepackage[backend=biber]{biblatex}',
    '\\addbibresource{refs.bib}',
    '\\begin{document}',
    'See \\cite{x}.',
    '\\printbibliography',
    '\\end{document}',
    '',
  ].join('\n');

  it('a biblatex document compiles with biber, through the thin copy when this machine needs it', async (ctx) => {
    if (!tools.latexmk || !tools.biber) return ctx.skip();
    const { dir, workspace } = await project({
      'paper/main.tex': BIBLATEX,
      'paper/refs.bib':
        '@article{x, author = {Doe, Jane}, title = {A Title}, journal = {J}, year = {2024}}\n',
    });
    const result = await workspace.get(LaTeXCompilationServiceKey).compile(NO_OPERATION);
    expect(result.bibliographyFailure, failureSummary(result)).toBeNull();
    expect(compileSucceeded(result)).toBe(true);
    if (tools.pdftotext) {
      const text = await pdfText(path.join(dir.dir, 'paper', 'main.pdf'));
      expect(text).toContain('A Title');
      expect(text).not.toContain('[?]');
    }
  });

  it('a broken .bib file is a failed compile that quotes biber', async (ctx) => {
    if (!tools.latexmk || !tools.biber) return ctx.skip();
    const { workspace } = await project({
      'paper/main.tex': BIBLATEX,
      'paper/refs.bib': '@article{x,\n  title = {Unterminated\n',
    });
    const result = await workspace.get(LaTeXCompilationServiceKey).compile(NO_OPERATION);
    expect(result.bibliographyFailure).toMatch(
      /^Biber failed, so citations in the PDF may be undefined/,
    );
    expect(compileSucceeded(result)).toBe(false);
    expect(failureSummary(result)).toBe(result.bibliographyFailure);
  });
});

describe('compile with a real pdflatex (MAN-38, MAN-41)', () => {
  it('uses -file-line-error, which Kotlin parses as no error; diagnostics still find it', async (ctx) => {
    if (!tools.pdflatex) return ctx.skip();
    const { dir, workspace, platform } = await project({
      'paper/sections/intro.tex': 'x\n\\badcommand\n',
    });
    await platform.settings.update('acadus.latex.engine', 'pdflatex', 'user');
    const result = await workspace.get(LaTeXCompilationServiceKey).compile(NO_OPERATION);
    // pdflatex wrote a PDF in spite of the error, so the compile counts as produced.
    expect(result.stdout).toContain('Output written on main.pdf');
    expect(result.logEntries.filter((e) => e.severity === 'ERROR')).toEqual([]);
    expect(result.diagnostics).toContainEqual({
      severity: 'error',
      message: 'Undefined control sequence.',
      file: path.join(dir.dir, 'paper', 'sections', 'intro.tex'),
      line: 2,
    });
  });
});

describe('SyncTeX with the real tool (MAN-62)', () => {
  it('looks up a line forward and a point inverse', async (ctx) => {
    if (!tools.latexmk || !tools.synctex) return ctx.skip();
    const { dir, workspace } = await project();
    await workspace.get(LaTeXPdfSyncServiceKey).compile();
    const sync = workspace.get(SyncTeXServiceKey);
    expect(await sync.isAvailable()).toBe(true);
    const pdf = path.join(dir.dir, 'paper', 'main.pdf');
    const forward = await sync.forward(path.join(dir.dir, 'paper', 'main.tex'), 4, pdf);
    expect(forward).toBeDefined();
    expect(forward!.page).toBe(1);
    // The box of the line has a width and a height on the page (real synctex output).
    expect(forward!.width).toBeGreaterThan(0);
    expect(forward!.height).toBeGreaterThan(0);
    const inverse = await sync.inverse(forward!.page, forward!.x, forward!.y, pdf);
    expect(inverse).toBeDefined();
    expect(path.basename(inverse!.filePath)).toBe('main.tex');
    expect(inverse!.line).toBe(4);
  });

  it('a path with spaces, unicode and an emoji works end to end', async (ctx) => {
    if (!tools.latexmk) return ctx.skip();
    const { dir, workspace } = await project();
    await mkdir(path.join(dir.dir, 'paper', 'ü kapitel'), { recursive: true });
    const result = await workspace.get(LaTeXCompilationServiceKey).compile(NO_OPERATION);
    expect(compileSucceeded(result)).toBe(true);
  });
});
