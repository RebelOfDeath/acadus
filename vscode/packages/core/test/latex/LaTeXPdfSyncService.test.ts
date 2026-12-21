import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { LaTeXPdfSyncServiceKey, LaTeXValuePropagator } from '../../src/latex';
import { type FakeResponse } from '../../src/testing';
import type { ProcessSpec } from '../../src/contracts';
import { LATEXMK_VERSION, PDF_WRITTEN } from './compileHelpers';
import { latexWorkspace } from './helpers';

const MAIN =
  '\\documentclass{article}\n\\usepackage{acadus}\n\\begin{document}\n\\input{sections/intro}\n\\end{document}\n';

function setup(
  respond: (spec: ProcessSpec, call: number) => FakeResponse | Promise<FakeResponse> = () => ({
    stdout: PDF_WRITTEN,
  }),
) {
  const ctx = latexWorkspace({
    'paper/main.tex': MAIN,
    'paper/sections/intro.tex': 'Intro \\acadusvalue{acc}.\n',
    'acadus-values.tex': '\\expandafter\\def\\csname acadus@acc\\endcsname{92.40\\%}\n',
  });
  let calls = 0;
  ctx.platform.process.when(['latexmk', '--version'], { stdout: `${LATEXMK_VERSION}\n` }).when(
    () => true,
    async (spec) => {
      const response = await respond(spec, calls++);
      if (response.exitCode === undefined || response.exitCode === 0) {
        await ctx.platform.fs.writeFile('/project/paper/main.pdf', 'pdf');
      }
      return response;
    },
  );
  const sync = ctx.workspace.get(LaTeXPdfSyncServiceKey);
  return { ctx, sync, engineRuns: () => calls };
}

const sha = (...parts: string[]) =>
  `sha256:${parts.reduce((h, p) => h.update(p), createHash('sha256')).digest('hex')}`;

describe('compile-inputs hash (MAN-48)', () => {
  it('is the SHA-256 over the closure bytes in closure order, then the values file', async () => {
    const { sync } = setup();
    expect(await sync.computeCompileInputsHash()).toBe(
      sha(
        MAIN,
        'Intro \\acadusvalue{acc}.\n',
        '\\expandafter\\def\\csname acadus@acc\\endcsname{92.40\\%}\n',
      ),
    );
  });

  it('leaves out the values file when it is missing, and the style files, figures and the bib always', async () => {
    const { ctx, sync } = setup();
    await ctx.platform.fs.remove('/project/acadus-values.tex');
    await ctx.platform.fs.writeFile('/project/paper/acadus.sty', 'sty');
    await ctx.platform.fs.writeFile('/project/paper/refs.bib', 'bib');
    await ctx.platform.fs.writeFile('/project/paper/fig.pdf', 'fig');
    expect(await sync.computeCompileInputsHash()).toBe(sha(MAIN, 'Intro \\acadusvalue{acc}.\n'));
  });

  it('hashes CRLF files by their bytes on disk', async () => {
    const { ctx, sync } = setup();
    await ctx.platform.fs.writeFile('/project/paper/sections/intro.tex', 'a\r\nb\r\n');
    expect(await sync.computeCompileInputsHash()).toBe(
      sha(MAIN, 'a\r\nb\r\n', '\\expandafter\\def\\csname acadus@acc\\endcsname{92.40\\%}\n'),
    );
  });

  it('ignores unsaved editor text (a compile reads the disk)', async () => {
    const { ctx, sync } = setup();
    const before = await sync.computeCompileInputsHash();
    await ctx.platform.documents.open('/project/paper/sections/intro.tex');
    ctx.platform.documents.typeInto('/project/paper/sections/intro.tex', 'typed but not saved');
    expect(await sync.computeCompileInputsHash()).toBe(before);
  });

  it('follows the configured values file path', async () => {
    const { ctx, sync } = setup();
    await ctx.platform.fs.writeFile('/project/vals/v.tex', 'other');
    await ctx.platform.settings.update(
      'acadus.latex.generatedValuesPath',
      'vals/v.tex',
      'workspace',
    );
    expect(await sync.computeCompileInputsHash()).toBe(
      sha(MAIN, 'Intro \\acadusvalue{acc}.\n', 'other'),
    );
  });

  it('is undefined without a root document', async () => {
    const ctx = latexWorkspace({ 'a.tex': 'x' });
    expect(
      await ctx.workspace.get(LaTeXPdfSyncServiceKey).computeCompileInputsHash(),
    ).toBeUndefined();
  });

  it('an unreadable file counts as empty and does not throw', async () => {
    const { ctx, sync } = setup();
    ctx.platform.fs.failNext('readFile');
    await expect(sync.computeCompileInputsHash()).resolves.toMatch(/^sha256:[0-9a-f]{64}$/);
  });
});

describe('compile state file (MAN-48, DSK-08)', () => {
  it('writes pretty JSON with four spaces, the three keys and no final newline', async () => {
    const { ctx, sync } = setup();
    await ctx.platform.fs.writeFile('/project/paper/main.pdf', 'pdf');
    await sync.saveState('sha256:abc');
    const text = await ctx.platform.fs.readText('/project/.acadus/latex-state.json');
    expect(text).toBe(
      `{\n    "compile_inputs_hash": "sha256:abc",\n    "compiled_at_iso": "${new Date(ctx.platform.clock.now()).toISOString()}",\n    "pdf_path": "paper/main.pdf"\n}`,
    );
  });

  it('writes an empty pdf path when there is no PDF, and creates the .acadus folder', async () => {
    const { ctx, sync } = setup();
    await sync.saveState('sha256:abc');
    expect(
      (
        JSON.parse(await ctx.platform.fs.readText('/project/.acadus/latex-state.json')) as {
          pdf_path: string;
        }
      ).pdf_path,
    ).toBe('');
  });

  it('writes through an atomic replace', async () => {
    const { ctx, sync } = setup();
    await sync.saveState('sha256:abc');
    expect(ctx.platform.fs.paths().filter((p) => p.endsWith('.tmp'))).toEqual([]);
    expect(ctx.platform.fs.writes.some((p) => /\.latex-state\.json\..*\.tmp$/.test(p))).toBe(true);
  });

  it('reads what the Kotlin plugin writes, ignoring unknown keys', async () => {
    const { ctx, sync } = setup();
    await ctx.platform.fs.writeFile(
      '/project/.acadus/latex-state.json',
      '{\n    "compile_inputs_hash": "sha256:x",\n    "compiled_at_iso": "2026-01-01T00:00:00Z",\n    "pdf_path": "paper/main.pdf",\n    "future": 1\n}',
    );
    expect(await sync.loadState()).toMatchObject({
      compile_inputs_hash: 'sha256:x',
      pdf_path: 'paper/main.pdf',
    });
  });

  it.each([
    ['missing file', undefined],
    ['empty file', ''],
    ['malformed JSON', '{ "compile_inputs_hash": '],
    ['not an object', '[1,2]'],
    ['a missing key', '{"compile_inputs_hash":"x","compiled_at_iso":"y"}'],
    ['a wrong type', '{"compile_inputs_hash":1,"compiled_at_iso":"y","pdf_path":"z"}'],
  ])('counts a %s as no state', async (_name, content) => {
    const { ctx, sync } = setup();
    if (content !== undefined)
      await ctx.platform.fs.writeFile('/project/.acadus/latex-state.json', content);
    expect(await sync.loadState()).toBeUndefined();
    expect(await sync.isPdfCurrent()).toBe(false);
  });
});

describe('isPdfCurrent and the PDF path', () => {
  it('is current right after a state save, stale after an included file changes, and current after a recompile', async () => {
    const { ctx, sync } = setup();
    await sync.saveState((await sync.computeCompileInputsHash())!);
    expect(await sync.isPdfCurrent()).toBe(true);
    await ctx.platform.fs.writeFile('/project/paper/sections/intro.tex', 'changed');
    expect(await sync.isPdfCurrent()).toBe(false);
    await sync.saveState((await sync.computeCompileInputsHash())!);
    expect(await sync.isPdfCurrent()).toBe(true);
  });

  it('is stale after the values file changes, and when the state file is deleted', async () => {
    const { ctx, sync } = setup();
    await sync.saveState((await sync.computeCompileInputsHash())!);
    await ctx.platform.fs.writeFile('/project/acadus-values.tex', 'new values');
    expect(await sync.isPdfCurrent()).toBe(false);
    await sync.saveState((await sync.computeCompileInputsHash())!);
    await ctx.platform.fs.remove('/project/.acadus/latex-state.json');
    expect(await sync.isPdfCurrent()).toBe(false);
  });

  it('counts as current when there is no root document', async () => {
    const ctx = latexWorkspace({ 'a.tex': 'x' });
    expect(await ctx.workspace.get(LaTeXPdfSyncServiceKey).isPdfCurrent()).toBe(true);
  });

  it('findPdfPath and hasCompiledPdf', async () => {
    const { ctx, sync } = setup();
    expect(await sync.findPdfPath()).toBeUndefined();
    expect(await sync.hasCompiledPdf()).toBe(false);
    await ctx.platform.fs.writeFile('/project/paper/main.pdf', 'pdf');
    expect(await sync.findPdfPath()).toBe('paper/main.pdf');
    expect(await sync.rootPdf()).toBe('/project/paper/main.pdf');
    expect(await sync.hasCompiledPdf()).toBe(true);
    const none = latexWorkspace({ 'a.tex': 'x' });
    expect(await none.workspace.get(LaTeXPdfSyncServiceKey).hasCompiledPdf()).toBe(true);
  });

  it('a project-relative PDF path in a folder with spaces', async () => {
    const ctx = latexWorkspace({
      'My Paper/main.tex': '\\documentclass{article}',
      'My Paper/main.pdf': 'x',
    });
    expect(await ctx.workspace.get(LaTeXPdfSyncServiceKey).findPdfPath()).toBe('My Paper/main.pdf');
  });
});

describe('compile with bookkeeping (XC-42, MAN-47)', () => {
  it('records the state, raises the events in order and sets the onboarding flag after a success', async () => {
    const { ctx, sync } = setup();
    const run = await sync.compile();
    expect(run.busy).toBe(false);
    expect(run.busy === false && run.result.exitCode).toBe(0);
    expect(ctx.platform.events.names).toEqual([
      'compileStarted',
      'pdfStateChanged',
      'compileFinished',
    ]);
    expect(ctx.platform.events.payloadsOf('compileStarted')).toEqual([
      { rootFile: '/project/paper/main.tex' },
    ]);
    expect(ctx.platform.events.payloadsOf('compileFinished')).toEqual([
      { rootFile: '/project/paper/main.tex', success: true, pdfPath: '/project/paper/main.pdf' },
    ]);
    expect(await sync.isPdfCurrent()).toBe(true);
    expect(ctx.platform.state.get('acadus.onboarding.compiled')).toBe(true);
  });

  it('on a failure keeps the state stale, raises compileFinished with the log and no pdfStateChanged', async () => {
    const { ctx, sync } = setup(() => ({
      exitCode: 12,
      stderr: 'Latexmk: Errors, so I did not complete making targets\n',
    }));
    const run = await sync.compile();
    expect(run.busy === false && run.result.exitCode).toBe(12);
    expect(ctx.platform.events.names).toEqual(['compileStarted', 'compileFinished']);
    const finished = ctx.platform.events.payloadsOf('compileFinished')[0]!;
    expect(finished.success).toBe(false);
    expect(finished.log).toContain('--- stderr ---');
    expect(finished.log).toContain('Latexmk: Errors, so I did not complete making targets');
    expect(await sync.loadState()).toBeUndefined();
    expect(ctx.platform.state.get('acadus.onboarding.compiled')).toBe(false);
  });

  it('a failed compile that still wrote a PDF reports it and leaves the state stale', async () => {
    const { ctx, sync } = setup(() => ({
      exitCode: 12,
      stdout: `${PDF_WRITTEN}Latexmk: Error return from 'biber main'\n`,
    }));
    await ctx.platform.fs.writeFile('/project/paper/main.pdf', 'pdf');
    await sync.compile();
    expect(ctx.platform.events.payloadsOf('compileFinished')[0]).toMatchObject({
      success: false,
      pdfPath: '/project/paper/main.pdf',
    });
    expect(await sync.isPdfCurrent()).toBe(false);
  });

  it('a compile with no root document fails with a log and no process', async () => {
    const ctx = latexWorkspace({ 'a.tex': 'no documentclass' });
    const sync = ctx.workspace.get(LaTeXPdfSyncServiceKey);
    const run = await sync.compile();
    expect(run.busy === false && run.result.stderr).toBe('No root document found');
    expect(ctx.platform.events.payloadsOf('compileFinished')[0]).toMatchObject({
      rootFile: '',
      success: false,
    });
    expect(ctx.platform.process.calls).toEqual([]);
  });

  it('one compile at a time: a second request while one runs is busy and starts nothing', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { sync, engineRuns } = setup(async () => {
      await gate;
      return { stdout: PDF_WRITTEN };
    });
    const first = sync.compile();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sync.isCompiling).toBe(true);
    expect(await sync.compile()).toEqual({ busy: true });
    release();
    expect((await first).busy).toBe(false);
    expect(sync.isCompiling).toBe(false);
    expect(engineRuns()).toBe(1);
    expect((await sync.compile()).busy).toBe(false);
  });

  it('the flag is released after a compile that throws', async () => {
    const { sync, ctx } = setup();
    ctx.platform.fs.failNext('stat');
    for (let i = 0; i < 3; i++) await sync.compile().catch(() => undefined);
    expect(sync.isCompiling).toBe(false);
  });
});

describe('PDF sync modes (MAN-49)', () => {
  async function stale() {
    const env = setup();
    await env.sync.saveState((await env.sync.computeCompileInputsHash())!);
    await env.ctx.platform.fs.writeFile('/project/paper/sections/intro.tex', 'changed');
    return env;
  }

  it('off does nothing', async () => {
    const { ctx, sync } = await stale();
    await ctx.platform.settings.update('acadus.latex.pdfSync', 'off', 'workspace');
    await sync.checkAndAct();
    expect(ctx.platform.prompts.calls).toEqual([]);
    expect(ctx.platform.process.calls).toEqual([]);
  });

  it('does nothing when the PDF is current', async () => {
    const { ctx, sync } = setup();
    await sync.saveState((await sync.computeCompileInputsHash())!);
    ctx.platform.prompts.lenient();
    await sync.checkAndAct();
    expect(ctx.platform.prompts.calls).toEqual([]);
  });

  it('notify shows one notification per distinct hash', async () => {
    const { ctx, sync } = await stale();
    ctx.platform.prompts.willNotify(undefined).willNotify(undefined);
    await sync.checkAndAct();
    await sync.checkAndAct();
    await sync.checkAndAct();
    const notes = ctx.platform.prompts.callsOf('notify');
    expect(notes).toHaveLength(1);
    expect(notes[0]!.args).toMatchObject({
      level: 'info',
      message: 'Manuscript PDF is out of date with propagated values',
      detail: 'Run LaTeX to get the updated numbers in the PDF.',
      actions: [
        { id: 'compile', label: 'Compile now' },
        { id: 'auto', label: 'Always compile automatically' },
      ],
    });
    await ctx.platform.fs.writeFile('/project/paper/sections/intro.tex', 'changed again');
    await sync.checkAndAct();
    expect(ctx.platform.prompts.callsOf('notify')).toHaveLength(2);
  });

  it('notify shows no second notification while the first is still open', async () => {
    const { ctx, sync } = await stale();
    let close: (answer: string | undefined) => void = () => undefined;
    let shown = 0;
    vi.spyOn(ctx.platform.prompts, 'notify').mockImplementation(() => {
      shown += 1;
      return new Promise((resolve) => {
        close = resolve;
      });
    });
    await sync.checkAndAct();
    await ctx.platform.fs.writeFile('/project/paper/sections/intro.tex', 'changed again');
    await sync.checkAndAct();
    expect(shown).toBe(1);
    close(undefined);
    await Promise.resolve();
    await ctx.platform.fs.writeFile('/project/paper/sections/intro.tex', 'changed a third time');
    await sync.checkAndAct();
    expect(shown).toBe(2);
  });

  it('Compile now compiles once', async () => {
    const { ctx, sync, engineRuns } = await stale();
    ctx.platform.prompts.willNotify('compile');
    await sync.checkAndAct();
    await vi_waitFor(() => engineRuns() === 1);
    expect(ctx.platform.prompts.progress[0]!.options.title).toBe('Compiling LaTeX manuscript…');
    expect(ctx.platform.settings.get('acadus.latex.pdfSync')).toBe('notify');
  });

  it('Always compile automatically sets the mode and compiles', async () => {
    const { ctx, sync, engineRuns } = await stale();
    ctx.platform.prompts.willNotify('auto');
    await sync.checkAndAct();
    await vi_waitFor(() => engineRuns() === 1);
    expect(ctx.platform.settings.get('acadus.latex.pdfSync')).toBe('auto');
    expect(ctx.platform.settings.updates.at(-1)).toMatchObject({
      key: 'acadus.latex.pdfSync',
      value: 'auto',
      target: 'workspace',
    });
  });

  it('auto compiles at once without a prompt, and two rapid triggers give one compile', async () => {
    const { ctx, sync, engineRuns } = await stale();
    await ctx.platform.settings.update('acadus.latex.pdfSync', 'auto', 'workspace');
    ctx.platform.prompts.lenient();
    await Promise.all([sync.onValuesWritten(), sync.onInputChanged()]);
    expect(engineRuns()).toBe(1);
    expect(ctx.platform.prompts.callsOf('notify')).toEqual([]);
    expect(await sync.isPdfCurrent()).toBe(true);
    await sync.onInputChanged();
    expect(engineRuns()).toBe(1);
  });

  it('a failing notification does not escape', async () => {
    const { sync } = await stale();
    // No scripted answer: the prompt rejects, and the check still resolves.
    await expect(sync.checkAndAct()).resolves.toBeUndefined();
  });

  it('compileIfPdfMissing compiles only without a PDF', async () => {
    const { ctx, sync, engineRuns } = setup();
    ctx.platform.prompts.lenient();
    await sync.compileIfPdfMissing();
    expect(engineRuns()).toBe(1);
    await sync.compileIfPdfMissing();
    expect(engineRuns()).toBe(1);
  });
});

describe('values file is part of the hash', () => {
  it('a propagation write changes the hash (the timestamp line counts)', async () => {
    const { ctx, sync } = setup();
    const before = await sync.computeCompileInputsHash();
    await ctx.platform.clock.advance(1000);
    const propagator = new LaTeXValuePropagator(ctx.workspace);
    await propagator.writeGeneratedValuesFile(
      [
        {
          id: 'a',
          script: 's',
          interpreter: 'project',
          inputs: [],
          artifacts: [{ id: 'acc', kind: 'value', path: 'x' }],
          args: [],
          env: {},
          tests: [],
        },
      ],
      () => '92.40%',
    );
    expect(await sync.computeCompileInputsHash()).not.toBe(before);
  });
});

async function vi_waitFor(check: () => boolean): Promise<void> {
  const end = Date.now() + 3000;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('condition not reached');
}
