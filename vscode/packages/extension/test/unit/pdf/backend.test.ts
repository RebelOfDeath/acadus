import { describe, expect, it } from 'vitest';
import { FakeProcessRunner, InMemoryFileSystem } from '@acadus/core/testing';
import type { PdfBackendEvent } from '../../../src/pdf/PdfBackend';
import { SyncTexCliBackend, engineFlags } from '../../../src/pdf/SyncTexCliBackend';

const MAIN = '\\documentclass{article}\n\\begin{document}\n\\input{chapters/a}\n\\end{document}\n';

function setup(opts: { runner?: FakeProcessRunner; now?: () => number } = {}) {
  const runner = opts.runner ?? new FakeProcessRunner();
  const fs = new InMemoryFileSystem({
    '/proj/paper/main.tex': MAIN,
    '/proj/paper/chapters/a.tex': 'Text\n',
    '/proj/paper/main.pdf': '%PDF',
  });
  fs.touch('/proj/paper/main.tex', 1000);
  fs.touch('/proj/paper/chapters/a.tex', 1000);
  fs.touch('/proj/paper/main.pdf', 2000);
  const backend = new SyncTexCliBackend({
    root: '/proj',
    runner,
    fs,
    ...(opts.now ? { now: opts.now } : {}),
  });
  return { runner, fs, backend };
}

describe('isPdfCurrent (out-of-date banner, MAN-55)', () => {
  it('is current when the PDF is newer than every source file in the include closure', async () => {
    const { backend } = setup();
    expect(await backend.isPdfCurrent('/proj/paper/main.pdf')).toBe(true);
  });

  it('is out of date when an included chapter is newer than the PDF', async () => {
    const { backend, fs } = setup();
    fs.touch('/proj/paper/chapters/a.tex', 3000);
    expect(await backend.isPdfCurrent('/proj/paper/main.pdf')).toBe(false);
  });

  it('is out of date when the root itself is newer', async () => {
    const { backend, fs } = setup();
    fs.touch('/proj/paper/main.tex', 5000);
    expect(await backend.isPdfCurrent('/proj/paper/main.pdf')).toBe(false);
  });

  it('is current for a PDF that is not a manuscript PDF', async () => {
    const { backend, fs } = setup();
    fs.setFile('/proj/other/paper.pdf', '%PDF');
    expect(await backend.isPdfCurrent('/proj/other/paper.pdf')).toBe(true);
  });

  it('is out of date when the PDF is missing', async () => {
    const { backend, fs } = setup();
    await fs.remove('/proj/paper/main.pdf');
    expect(await backend.isPdfCurrent('/proj/paper/main.pdf')).toBe(false);
  });

  it('ignores a source file that disappeared', async () => {
    const { backend, fs } = setup();
    await fs.remove('/proj/paper/chapters/a.tex');
    expect(await backend.isPdfCurrent('/proj/paper/main.pdf')).toBe(true);
  });
});

describe('compile', () => {
  const ok = { exitCode: 0, stdout: 'Output written on main.pdf (3 pages)' };

  it('runs latexmk with synctex and file-line-error in the root folder', async () => {
    let t = 10_000;
    const runner = new FakeProcessRunner().when(['latexmk', '**'], ok);
    const { backend } = setup({ runner, now: () => t++ });
    const run = await backend.compile();
    expect(run.busy).toBe(false);
    expect(runner.calls[0]?.argv.slice(1)).toEqual([
      '-pdf',
      '-interaction=nonstopmode',
      '-file-line-error',
      '-synctex=1',
      'main.tex',
    ]);
    expect(runner.calls[0]?.cwd).toBe('/proj/paper');
    if (!run.busy) {
      expect(run.outcome.success).toBe(true);
      expect(run.pdfPath).toBe('/proj/paper/main.pdf');
      expect(run.rootFile).toBe('/proj/paper/main.tex');
    }
  });

  it('is current after a successful compile even when latexmk left the PDF untouched', async () => {
    const t = 10_000;
    const runner = new FakeProcessRunner().when(['latexmk', '**'], ok);
    const { backend, fs } = setup({ runner, now: () => t });
    fs.touch('/proj/paper/chapters/a.tex', 5000);
    expect(await backend.isPdfCurrent('/proj/paper/main.pdf')).toBe(false);
    await backend.compile();
    expect(await backend.isPdfCurrent('/proj/paper/main.pdf')).toBe(true);
    fs.touch('/proj/paper/chapters/a.tex', 20_000);
    expect(await backend.isPdfCurrent('/proj/paper/main.pdf')).toBe(false);
  });

  it('runs one compile at a time: a second request while one runs is busy (XC-42)', async () => {
    const runner = new FakeProcessRunner().when(['latexmk', '**'], { ...ok, delayMs: 50 });
    const { backend } = setup({ runner });
    const first = backend.compile();
    expect(backend.isCompiling).toBe(true);
    const second = await backend.compile();
    expect(second).toEqual({ busy: true });
    expect((await first).busy).toBe(false);
    expect(runner.callsTo('latexmk')).toHaveLength(1);
    expect(backend.isCompiling).toBe(false);
  });

  it('allows a new compile after one failed', async () => {
    const runner = new FakeProcessRunner()
      .when(
        ['latexmk', '**'],
        { exitCode: 12, stdout: './main.tex:5: Undefined control sequence.\n' },
        { times: 1 },
      )
      .when(['latexmk', '**'], ok);
    const { backend } = setup({ runner });
    const a = await backend.compile();
    const b = await backend.compile();
    expect(a.busy || a.outcome.success).toBe(false);
    expect(!b.busy && b.outcome.success).toBe(true);
  });

  it('reports a failure with the summary, the diagnostics and the log', async () => {
    const runner = new FakeProcessRunner().when(['latexmk', '**'], {
      exitCode: 12,
      stdout: './chapters/a.tex:7: Undefined control sequence.\nl.7 \\foo\n',
      stderr: 'Latexmk: errors',
    });
    const { backend } = setup({ runner });
    const run = await backend.compile();
    expect(run.busy).toBe(false);
    if (run.busy) return;
    expect(run.outcome.success).toBe(false);
    expect(run.outcome.summary).toBe('Line 7: Undefined control sequence.');
    expect(run.outcome.diagnostics).toEqual([
      {
        file: '/proj/paper/chapters/a.tex',
        line: 7,
        severity: 'error',
        message: 'Undefined control sequence.',
      },
    ]);
    expect(run.outcome.log).toContain('Errors:\nLine 7: Undefined control sequence.');
  });

  it('counts a compile that produced a PDF despite errors as a success with errors', async () => {
    const runner = new FakeProcessRunner().when(['latexmk', '**'], {
      exitCode: 12,
      stdout: './main.tex:4: Undefined control sequence.\nOutput written on main.pdf (1 page)\n',
    });
    const { backend } = setup({ runner });
    const run = await backend.compile();
    expect(!run.busy && run.outcome.success && run.outcome.errorCount).toBe(1);
  });

  it('fails with a message when latexmk cannot start, and with a timeout summary', async () => {
    const missing = new FakeProcessRunner().when(['latexmk', '**'], {
      startError: { code: 'ENOENT', message: 'spawn latexmk ENOENT' },
      exitCode: null,
    });
    const a = await setup({ runner: missing }).backend.compile();
    expect(!a.busy && a.outcome.summary).toContain('could not start');
    const slow = new FakeProcessRunner().when(['latexmk', '**'], { hang: true });
    const { backend } = setup({ runner: slow });
    const timed = new SyncTexCliBackend({
      root: '/proj',
      runner: slow,
      fs: new InMemoryFileSystem({ '/proj/paper/main.tex': MAIN }),
      timeoutSeconds: () => 0.05,
    });
    const b = await timed.compile();
    expect(!b.busy && b.outcome.timedOut).toBe(true);
    expect(backend.isCompiling).toBe(false);
  });

  it('fails clearly when there is no root document', async () => {
    const backend = new SyncTexCliBackend({
      root: '/empty',
      runner: new FakeProcessRunner(),
      fs: new InMemoryFileSystem({ '/empty/notes.txt': 'x' }),
    });
    const run = await backend.compile();
    expect(!run.busy && run.outcome.success).toBe(false);
    expect(!run.busy && run.outcome.summary).toContain('No root document');
    expect(backend.isCompiling).toBe(false);
  });

  it('emits compileStarted, pdfStateChanged and compileFinished, and survives a throwing listener', async () => {
    const runner = new FakeProcessRunner().when(['latexmk', '**'], ok);
    const { backend } = setup({ runner });
    const seen: string[] = [];
    backend.onEvent(() => {
      throw new Error('bad listener');
    });
    const sub = backend.onEvent((e: PdfBackendEvent) => seen.push(e.type));
    await backend.compile();
    expect(seen).toEqual(['compileStarted', 'pdfStateChanged', 'compileFinished']);
    sub.dispose();
    await backend.compile();
    expect(seen).toHaveLength(3);
  });

  it('maps the engine setting to latexmk flags', () => {
    expect(engineFlags('latexmk')).toEqual(['-pdf']);
    expect(engineFlags('pdflatex')).toEqual(['-pdf']);
    expect(engineFlags('xelatex')).toEqual(['-xelatex']);
    expect(engineFlags('lualatex')).toEqual(['-lualatex']);
    expect(engineFlags('nonsense')).toEqual(['-pdf']);
  });

  it('uses the tool found outside PATH', async () => {
    const runner = new FakeProcessRunner()
      .provide('latexmk', '/Library/TeX/texbin/latexmk')
      .when(['latexmk', '**'], ok);
    const { backend } = setup({ runner });
    await backend.compile();
    expect(runner.calls[0]?.argv[0]).toBe('/Library/TeX/texbin/latexmk');
  });
});

describe('startup helpers', () => {
  it('knows whether the root document has a PDF (XC-51)', async () => {
    const { backend, fs } = setup();
    expect(await backend.hasCompiledPdf()).toBe(true);
    await fs.remove('/proj/paper/main.pdf');
    expect(await backend.hasCompiledPdf()).toBe(false);
  });

  it('counts a project without a manuscript as having nothing to compile', async () => {
    const backend = new SyncTexCliBackend({
      root: '/none',
      runner: new FakeProcessRunner(),
      fs: new InMemoryFileSystem(),
    });
    expect(await backend.hasCompiledPdf()).toBe(true);
  });

  it('reports whether a compiler can be started', async () => {
    const found = new FakeProcessRunner().provide('latexmk');
    expect(await setup({ runner: found }).backend.isCompilerAvailable()).toBe(true);
    expect(await setup().backend.isCompilerAvailable()).toBe(false);
  });

  it('gives a different inputs digest after a source file changes', async () => {
    const { backend, fs } = setup();
    const a = await backend.inputsHash();
    expect(a).toMatch(/^mtime:[0-9a-f]{64}$/);
    expect(await backend.inputsHash()).toBe(a);
    fs.touch('/proj/paper/chapters/a.tex', 9999);
    expect(await backend.inputsHash()).not.toBe(a);
  });

  it('honours acadus.latex.rootDocument', async () => {
    const fs = new InMemoryFileSystem({
      '/proj/thesis/book.tex': '\\documentclass{book}',
      '/proj/paper/main.tex': MAIN,
    });
    const backend = new SyncTexCliBackend({
      root: '/proj',
      runner: new FakeProcessRunner(),
      fs,
      rootDocument: () => 'thesis/book.tex',
    });
    expect(await backend.rootDocument()).toBe('/proj/thesis/book.tex');
  });

  it('finds the root document of a PDF, and none for a PDF without a source next to it', async () => {
    const { backend } = setup();
    expect(await backend.rootForPdf('/proj/paper/main.pdf')).toBe('/proj/paper/main.tex');
    expect(await backend.rootForPdf('/proj/paper/figure.pdf')).toBeUndefined();
  });
});
