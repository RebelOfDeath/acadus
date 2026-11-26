import { describe, expect, it } from 'vitest';
import { CancellationTokenSource, NO_OPERATION, operation } from '../../src/contracts';
import {
  type CompilationResult,
  compileSucceeded,
  compileErrors,
  compileWarnings,
  failureSummary,
  formatFailureLog,
  LaTeXCompilationService,
  LaTeXCompilationServiceKey,
  LaTeXToolchainCheck,
  latexInstallUrl,
  pdfProduced,
} from '../../src/latex';
import { FakeProcessRunner } from '../../src/testing';
import { latexWorkspace } from './helpers';
import {
  compileSetup,
  LIPO_STDERR,
  LATEXMK_VERSION,
  PDF_WRITTEN,
  writeLog,
  type CompileSetup,
} from './compileHelpers';

const BIBER_LIPO_STDOUT = `${PDF_WRITTEN}Latexmk: Error return from 'biber report'\n`;
const compile = (s: CompileSetup, op = NO_OPERATION) =>
  s.service.compileFile('report.tex', '/project/paper', op);
const thinDir = (path: string | undefined) => path?.split(':')[0];

describe('LaTeXCompilationTest command lines (ported, MAN-38)', () => {
  it.each([
    ['latexmk', ['latexmk', '-pdf', '-interaction=nonstopmode', '-synctex=1', 'main.tex']],
    [
      'pdflatex',
      ['pdflatex', '-interaction=nonstopmode', '-synctex=1', '-file-line-error', 'main.tex'],
    ],
    [
      'xelatex',
      ['xelatex', '-interaction=nonstopmode', '-synctex=1', '-file-line-error', 'main.tex'],
    ],
    [
      'lualatex',
      ['lualatex', '-interaction=nonstopmode', '-synctex=1', '-file-line-error', 'main.tex'],
    ],
  ] as const)('testBuildCommandLine for %s', async (engine, argv) => {
    const s = await compileSetup({ respond: () => ({ stdout: PDF_WRITTEN }) });
    expect(s.service.buildCommandLine(engine, 'main.tex')).toEqual(argv);
  });

  it('runs the configured engine in the root document folder', async () => {
    for (const engine of ['latexmk', 'pdflatex', 'xelatex', 'lualatex'] as const) {
      const s = await compileSetup({ engine, respond: () => ({ stdout: PDF_WRITTEN }) });
      const result = await compile(s);
      expect(result.exitCode).toBe(0);
      expect(s.engineCalls).toHaveLength(1);
      expect(s.engineCalls[0]!.argv).toEqual(s.service.buildCommandLine(engine, 'report.tex'));
      expect(s.engineCalls[0]!.cwd).toBe('/project/paper');
    }
  });

  it('a root file name with spaces and unicode reaches the engine as one argument', async () => {
    const s = await compileSetup({ respond: () => ({ stdout: PDF_WRITTEN }) });
    await s.service.compileFile('mein bericht ü.tex', '/project/paper', NO_OPERATION);
    expect(s.engineCalls[0]!.argv.at(-1)).toBe('mein bericht ü.tex');
  });

  it('fails with "LaTeX engine not found" when the engine does not answer --version', async () => {
    const ctx = latexWorkspace({ 'paper/report.tex': '\\documentclass{article}' });
    const service = new LaTeXCompilationService(ctx.workspace);
    const result = await service.compileFile('report.tex', '/project/paper', NO_OPERATION);
    expect(result).toMatchObject({ exitCode: 1, stderr: 'LaTeX engine not found' });
    expect(ctx.platform.process.calls.map((c) => c.argv)).toEqual([['latexmk', '--version']]);
    expect(await ctx.platform.fs.stat('/project/paper/acadus.sty')).toBeUndefined();
  });

  it('compile() with no root document is a failed result, not an exception', async () => {
    const s = await compileSetup({ respond: () => ({}), files: {} });
    await s.platform.fs.remove('/project/paper', { recursive: true });
    const result = await s.workspace.get(LaTeXCompilationServiceKey).compile(NO_OPERATION);
    expect(result).toMatchObject({ exitCode: 1, stderr: 'No root document found', logEntries: [] });
  });

  it('compile() finds the root document and compiles in its folder', async () => {
    const s = await compileSetup({ respond: () => ({ stdout: PDF_WRITTEN }) });
    const result = await s.workspace.get(LaTeXCompilationServiceKey).compile(NO_OPERATION);
    expect(result.rootFile).toBe('/project/paper/report.tex');
    expect(s.engineCalls[0]!.cwd).toBe('/project/paper');
    expect(s.engineCalls[0]!.argv.at(-1)).toBe('report.tex');
  });

  it('a process that cannot start gives exit code 1 and the message', async () => {
    const s = await compileSetup({
      respond: () => ({ startError: { code: 'EACCES', message: 'permission denied' } }),
    });
    const result = await compile(s);
    expect(result).toMatchObject({
      exitCode: 1,
      stdout: '',
      stderr: 'Compilation failed: permission denied',
    });
    expect(compileSucceeded(result)).toBe(false);
  });

  it('reports progress', async () => {
    const s = await compileSetup({ respond: () => ({ stdout: PDF_WRITTEN }) });
    const messages: (string | undefined)[] = [];
    await compile(s, operation({ progress: { report: (step) => messages.push(step.message) } }));
    expect(messages).toEqual(['Compiling report.tex...']);
  });
});

describe('compile sequence (MAN-39)', () => {
  it('clears the stale latexmk cache and runs again when latexmk replays an old error', async () => {
    const s = await compileSetup({
      respond: (_spec, call) =>
        call === 0
          ? {
              exitCode: 12,
              stdout: "Latexmk: 'x' gave an error in previous invocation of latexmk.\n",
            }
          : { exitCode: 0, stdout: PDF_WRITTEN },
    });
    await s.platform.fs.writeFile('/project/paper/report.fdb_latexmk', 'x');
    await s.platform.fs.writeFile('/project/paper/report.fls', 'x');
    const messages: (string | undefined)[] = [];
    const result = await compile(
      s,
      operation({ progress: { report: (step) => messages.push(step.message) } }),
    );
    expect(s.engineCalls).toHaveLength(2);
    expect(result.exitCode).toBe(0);
    expect(await s.platform.fs.stat('/project/paper/report.fdb_latexmk')).toBeUndefined();
    expect(await s.platform.fs.stat('/project/paper/report.fls')).toBeUndefined();
    expect(messages).toEqual([
      'Compiling report.tex...',
      'Clearing stale build cache and recompiling…',
    ]);
  });

  it('does not run again when the exit code is 0 or the phrase is missing', async () => {
    const zero = await compileSetup({
      respond: () => ({ exitCode: 0, stdout: 'gave an error in previous invocation' }),
    });
    await compile(zero);
    expect(zero.engineCalls).toHaveLength(1);
    const plain = await compileSetup({ respond: () => ({ exitCode: 12, stdout: '! Boom.' }) });
    await compile(plain);
    expect(plain.engineCalls).toHaveLength(1);
  });

  it('copies both style files from the bundled resources before the engine runs', async () => {
    const s = await compileSetup({
      respond: async (_spec, _call, ctx) => {
        expect(await ctx.platform.fs.stat('/project/paper/acadus.sty')).toBeDefined();
        expect(await ctx.platform.fs.stat('/project/paper/acadus-values.sty')).toBeDefined();
        return { stdout: PDF_WRITTEN };
      },
    });
    await compile(s);
    const bundled = await s.platform.resources.readText('latex/acadus.sty');
    expect(await s.platform.fs.readText('/project/paper/acadus.sty')).toBe(bundled);
  });

  it('reads the log, prepends the bibliography failure, and parses diagnostics', async () => {
    const s = await compileSetup({
      files: { 'paper/report.tex': '\\documentclass{article}\n' },
      respond: async (_spec, _call, ctx) => {
        await writeLog(
          ctx,
          ['(./report.tex', '! Undefined control sequence.', 'l.1 \\x', ')'].join('\n'),
        );
        return { exitCode: 1, stdout: PDF_WRITTEN };
      },
    });
    const result = await compile(s);
    expect(result.logEntries).toEqual([
      { severity: 'ERROR', message: 'Undefined control sequence.', line: 1 },
    ]);
    expect(result.diagnostics).toEqual([
      {
        severity: 'error',
        message: 'Undefined control sequence.',
        file: '/project/paper/report.tex',
        line: 1,
      },
    ]);
    expect(compileSucceeded(result)).toBe(true);
  });

  it('ensures the values file through the propagation service before compiling', async () => {
    const calls: string[] = [];
    const s = await compileSetup({
      respond: () => {
        calls.push('engine');
        return { stdout: PDF_WRITTEN };
      },
    });
    // Replace the registered port with a recording one through a second workspace service lookup.
    const original = s.workspace.tryGet.bind(s.workspace);
    (s.workspace as { tryGet: unknown }).tryGet = (key: { id: string }) =>
      key.id === 'acadus.propagation'
        ? { ensureValuesFileWritten: () => Promise.resolve(void calls.push('values')) }
        : original(key as never);
    await compile(s);
    expect(calls).toEqual(['values', 'engine']);
  });

  it('a failing values step is logged and the compile still runs', async () => {
    const s = await compileSetup({ respond: () => ({ stdout: PDF_WRITTEN }) });
    (s.workspace as { tryGet: unknown }).tryGet = () => ({
      ensureValuesFileWritten: () => Promise.reject(new Error('boom')),
    });
    const result = await compile(s);
    expect(result.exitCode).toBe(0);
    expect(
      s.platform.log.entries.some((e) => /generated values file/.test(String(e.message))),
    ).toBe(true);
  });
});

describe('timeout and cancellation (MAN-39, FIXED)', () => {
  it('reports a timeout as its own condition', async () => {
    const s = await compileSetup({ respond: () => ({ hang: true }) });
    await s.platform.settings.update('acadus.execution.timeoutSeconds', 1, 'user');
    const result = await compile(s);
    expect(result.timedOut).toBe(true);
    expect(result.timeoutSeconds).toBe(1);
    expect(compileSucceeded(result)).toBe(false);
    expect(failureSummary(result)).toBe('LaTeX timed out after 1 seconds');
    expect(s.engineCalls[0]!.timeoutMs).toBe(1000);
  }, 10_000);

  it('a cancelled compile stops the process, and nothing else runs afterwards', async () => {
    const source = new CancellationTokenSource();
    const s = await compileSetup({ respond: () => ({ hang: true }) });
    const running = compile(s, operation({ token: source.token }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    source.cancel();
    const result = await running;
    expect(result.cancelled).toBe(true);
    expect(compileSucceeded(result)).toBe(false);
    expect(failureSummary(result)).toBe('LaTeX compilation was cancelled');
    expect(s.engineCalls).toHaveLength(1);
    expect(s.engineCalls[0]!.token).toBe(source.token);
  });

  it('a token that is already cancelled stops the first run at once', async () => {
    const source = new CancellationTokenSource();
    source.cancel();
    const s = await compileSetup({ respond: () => ({ hang: true }) });
    const result = await compile(s, operation({ token: source.token }));
    expect(result.cancelled).toBe(true);
  });

  it('cancelling during the cache retry ends the retry', async () => {
    const source = new CancellationTokenSource();
    const s = await compileSetup({
      respond: (_spec, call) =>
        call === 0
          ? { exitCode: 12, stdout: 'gave an error in previous invocation' }
          : { hang: true },
    });
    const running = compile(s, operation({ token: source.token }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    source.cancel();
    expect((await running).cancelled).toBe(true);
    expect(s.engineCalls).toHaveLength(2);
  });
});

describe('BibliographyCompileTest (ported, MAN-43, MAN-44)', () => {
  const lipoThenOk = (spec: { env?: Readonly<Record<string, string | undefined>> }) =>
    spec.env?.['PATH'] === undefined
      ? { exitCode: 12, stdout: BIBER_LIPO_STDOUT, stderr: LIPO_STDERR }
      : {
          exitCode: 0,
          stdout: `Output written on report.pdf (1 page, 21000 bytes).\nLatexmk: All targets (report.pdf) are up-to-date\n`,
        };

  it('testALipoFailureIsWorkedAroundWithAThinBiber', async () => {
    const s = await compileSetup({ respond: (spec) => lipoThenOk(spec) });
    const result = await compile(s);
    expect(s.runs).toHaveLength(2);
    expect(s.runs[0]).toBeUndefined();
    const dir = thinDir(s.runs[1])!;
    expect(dir.startsWith('/cache/biber/')).toBe(true);
    expect(await s.platform.fs.stat(`${dir}/biber`)).toBeDefined();
    expect(compileSucceeded(result)).toBe(true);
    expect(result.bibliographyFailure).toBeNull();
  });

  it('puts the thin biber first and keeps the rest of the PATH the command would have had', async () => {
    const s = await compileSetup({ respond: (spec) => lipoThenOk(spec) });
    await compile(s);
    const parts = s.runs[1]!.split(':');
    expect(parts.slice(1).join(':')).toBe('/usr/local/bin:/usr/bin:/bin');
  });

  it('clears the latexmk cache before the second run and reports progress', async () => {
    const s = await compileSetup({ respond: (spec) => lipoThenOk(spec) });
    await s.platform.fs.writeFile('/project/paper/report.fdb_latexmk', 'x');
    const messages: (string | undefined)[] = [];
    await compile(s, operation({ progress: { report: (step) => messages.push(step.message) } }));
    expect(await s.platform.fs.stat('/project/paper/report.fdb_latexmk')).toBeUndefined();
    expect(messages).toContain('Biber could not start; compiling with a thin copy of it…');
  });

  it('testLaterCompilesUseTheThinBiberFromTheStart', async () => {
    const s = await compileSetup({ respond: (spec) => lipoThenOk(spec) });
    await compile(s);
    s.runs.length = 0;
    const result = await compile(s);
    expect(s.runs).toHaveLength(1);
    expect(s.runs[0]).toBeDefined();
    expect(compileSucceeded(result)).toBe(true);
  });

  it('testALipoFailureWithoutAWorkaroundIsAReadableCompileError', async () => {
    const s = await compileSetup({
      osName: 'Linux',
      respond: () => ({ exitCode: 12, stdout: BIBER_LIPO_STDOUT, stderr: LIPO_STDERR }),
    });
    const result = await compile(s);
    expect(s.runs).toHaveLength(1);
    expect(compileSucceeded(result)).toBe(false);
    expect(pdfProduced(result)).toBe(true);
    const message = compileErrors(result)[0]!.message;
    expect(
      message.startsWith('Biber could not start, so every citation in the PDF is undefined.'),
    ).toBe(true);
    expect(message).toContain('lipo -extract_family');
    expect(message).toContain('Acadus could not work around it');
    expect(failureSummary(result)).toBe(message);
  });

  it('testABibtexErrorIsACompileError', async () => {
    const stdout =
      "Output written on report.pdf (1 page).\nCollected error summary (may duplicate other messages):\n  bibtex report: Bibtex errors: See file 'report.blg'\n";
    const s = await compileSetup({
      respond: async (_spec, _call, ctx) => {
        await ctx.platform.fs.writeFile(
          '/project/paper/report.blg',
          "I couldn't open database file nosuch.bib\n(There was 1 error message)\n",
        );
        ctx.platform.fs.touch('/project/paper/report.blg', ctx.platform.clock.now());
        return { exitCode: 12, stdout };
      },
    });
    const result = await compile(s);
    expect(s.runs).toHaveLength(1);
    expect(s.runs[0]).toBeUndefined();
    expect(compileSucceeded(result)).toBe(false);
    expect(result.bibliographyFailure).toBe(
      "BibTeX failed, so citations in the PDF may be undefined: I couldn't open database file nosuch.bib",
    );
  });

  it('testAStaleBlgFromAnEarlierRunIsNotBlamed', async () => {
    const stdout =
      "Output written on report.pdf (1 page).\nCollected error summary (may duplicate other messages):\n  bibtex report: Bibtex errors: See file 'report.blg'\n";
    const s = await compileSetup({
      respond: () => ({ exitCode: 12, stdout }),
      files: { 'paper/report.blg': "I couldn't open database file old.bib\n" },
    });
    s.platform.fs.touch('/project/paper/report.blg', s.platform.clock.now() - 60_000);
    const result = await compile(s);
    expect(result.bibliographyFailure).toBe(
      "BibTeX failed, so citations in the PDF may be undefined: Bibtex errors: See file 'report.blg'",
    );
  });

  it('a .blg written one second before the run started still counts', async () => {
    const stdout =
      "Collected error summary (may duplicate other messages):\n  bibtex report: Bibtex errors: See file 'report.blg'\n";
    const s = await compileSetup({
      respond: () => ({ exitCode: 12, stdout }),
      files: { 'paper/report.blg': "I couldn't open database file x.bib\n" },
    });
    s.platform.fs.touch('/project/paper/report.blg', s.platform.clock.now() - 900);
    expect((await compile(s)).bibliographyFailure).toContain("I couldn't open database file x.bib");
  });

  it('testUnaffectedCompilesBehaveAsBefore', async () => {
    const s = await compileSetup({
      respond: () => ({
        exitCode: 12,
        stdout:
          '! Undefined control sequence.\nl.3 \\foo\nOutput written on report.pdf (1 page).\n',
        stderr: 'Latexmk: Errors, so I did not complete making targets\n',
      }),
    });
    const result = await compile(s);
    expect(s.runs).toHaveLength(1);
    expect(s.runs[0]).toBeUndefined();
    expect(compileSucceeded(result)).toBe(true);
    expect(result.bibliographyFailure).toBeNull();
    expect(result.logEntries).toEqual([]);
  });

  it('testOtherEnginesNeverUseTheWorkaround', async () => {
    const s = await compileSetup({ engine: 'pdflatex', respond: () => ({ stdout: PDF_WRITTEN }) });
    await s.biber.prepare(undefined); // a thin copy exists, but pdflatex never runs biber
    s.runs.length = 0;
    await compile(s);
    expect(s.runs).toEqual([undefined]);
  });
});

describe('CompileFailureSummaryTest (ported, MAN-42)', () => {
  const result = (parts: Partial<CompilationResult>): CompilationResult => ({
    exitCode: 12,
    logEntries: [],
    stdout: '',
    stderr: '',
    durationMs: 10,
    ...parts,
  });

  it('testAParsedErrorWins', () => {
    expect(
      failureSummary(
        result({
          logEntries: [{ severity: 'ERROR', message: 'Undefined control sequence.', line: 42 }],
        }),
      ),
    ).toBe('Line 42: Undefined control sequence.');
  });

  it('a parsed error without a line has no prefix', () => {
    expect(
      failureSummary(result({ logEntries: [{ severity: 'ERROR', message: 'Biber failed' }] })),
    ).toBe('Biber failed');
  });

  it('testTheTexErrorLineAndItsLineNumberAreUsed', () => {
    const stdout =
      "(./main.tex\n! LaTeX Error: File `icml2026.sty' not found.\n\nType X to quit.\nl.15 \\usepackage\n";
    expect(failureSummary(result({ stdout }))).toBe(
      "Line 15: LaTeX Error: File `icml2026.sty' not found.",
    );
  });

  it('the line number is looked for within six lines only', () => {
    const stdout = ['! Bad.', '1', '2', '3', '4', '5', '6', 'l.9 x'].join('\n');
    expect(failureSummary(result({ stdout }))).toBe('Bad.');
  });

  it('testLatexmkBoilerplateIsSkipped', () => {
    const stderr =
      'Latexmk: Sometimes, the -f option can be used to get latexmk\n  to try to force complete processing.\nLatexmk: Errors, so I did not complete making targets\n';
    expect(failureSummary(result({ stderr }))).toBe(
      'Latexmk: Errors, so I did not complete making targets',
    );
  });

  it('prefers a stderr line that mentions an error or a failure', () => {
    expect(failureSummary(result({ stderr: 'first line\nsomething FAILED here\nlast' }))).toBe(
      'something FAILED here',
    );
    expect(failureSummary(result({ stderr: 'only line' }))).toBe('only line');
  });

  it('testNothingUsefulFallsBackToTheLog', () => {
    expect(failureSummary(result({}))).toBe(
      'LaTeX did not produce a PDF; open the log for details.',
    );
    expect(failureSummary(result({ stderr: 'Use the -f option\n\n' }))).toBe(
      'LaTeX did not produce a PDF; open the log for details.',
    );
  });
});

describe('compile result and failure log (MAN-40, MAN-47)', () => {
  const base: CompilationResult = {
    exitCode: 0,
    logEntries: [],
    stdout: '',
    stderr: '',
    durationMs: 1,
  };

  const table: [Partial<CompilationResult>, boolean, boolean][] = [
    [{ exitCode: 0 }, true, true],
    [{ exitCode: 12, stdout: 'Output written on x.pdf' }, true, true],
    [{ exitCode: 12, stdout: 'nothing' }, false, false],
    [{ exitCode: 0, bibliographyFailure: 'Biber failed' }, true, false],
    [{ exitCode: 12, stdout: 'Output written on x.pdf', bibliographyFailure: 'x' }, true, false],
    [{ exitCode: 0, timedOut: true }, true, false],
    [{ exitCode: 0, cancelled: true }, true, false],
    [{ exitCode: 1, stderr: 'LaTeX engine not found' }, false, false],
  ];
  it.each(table)('%j: pdfProduced %s, success %s', (parts, produced, success) => {
    const result = { ...base, ...parts };
    expect(pdfProduced(result)).toBe(produced);
    expect(compileSucceeded(result)).toBe(success);
  });

  it('errors and warnings are the entries by severity', () => {
    const result: CompilationResult = {
      ...base,
      logEntries: [
        { severity: 'WARNING', message: 'w' },
        { severity: 'ERROR', message: 'e' },
        { severity: 'INFO', message: 'i' },
      ],
    };
    expect(compileErrors(result).map((e) => e.message)).toEqual(['e']);
    expect(compileWarnings(result).map((e) => e.message)).toEqual(['w']);
  });

  it('formats the failure log with errors, stdout and stderr', () => {
    const text = formatFailureLog({
      ...base,
      exitCode: 12,
      logEntries: [{ severity: 'ERROR', message: 'Boom.', line: 7 }],
      stdout: 'out\n',
      stderr: 'err\n',
    });
    expect(text).toBe('Errors:\nLine 7: Boom.\n\n--- stdout ---\nout\n\n\n--- stderr ---\nerr\n\n');
  });

  it('shows (empty) for blank stdout, no stderr section when blank, and keeps Kotlin\'s "Line null"', () => {
    expect(formatFailureLog({ ...base, stdout: '  ', stderr: ' ' })).toBe(
      '--- stdout ---\n(empty)\n',
    );
    expect(
      formatFailureLog({ ...base, logEntries: [{ severity: 'ERROR', message: 'x' }] }),
    ).toContain('Line null: x');
  });
});

describe('toolchain checks (MAN-45)', () => {
  const check = (runner: FakeProcessRunner) => new LaTeXToolchainCheck(runner);

  it('validate reports the first non-blank line of stdout, else stderr', async () => {
    const runner = new FakeProcessRunner()
      .when(['latexmk', '--version'], { stdout: `\n${LATEXMK_VERSION}\nmore\n` })
      .when(['xelatex', '--version'], { stderr: '  XeTeX 3.1  \n' });
    expect(await check(runner).validate('latexmk')).toEqual({
      found: true,
      detail: LATEXMK_VERSION,
    });
    expect(await check(runner).validate('xelatex')).toEqual({ found: true, detail: 'XeTeX 3.1' });
    expect(runner.calls[0]).toMatchObject({ timeoutMs: 5000 });
  });

  it('validate reports a missing engine and a silent one', async () => {
    const runner = new FakeProcessRunner().when(['pdflatex', '--version'], { stdout: '\n  \n' });
    expect(await check(runner).validate('latexmk')).toEqual({
      found: false,
      detail: 'latexmk not found on PATH',
    });
    expect(await check(runner).validate('pdflatex')).toEqual({
      found: false,
      detail: 'pdflatex did not respond',
    });
  });

  it('validateBibliographyBackend: missing, failing, fine', async () => {
    const copy = { prepare: () => Promise.reject(new Error('unused')) } as never;
    const missing = new FakeProcessRunner();
    expect(await check(missing).validateBibliographyBackend('biber', undefined, copy)).toEqual({
      found: false,
      detail: 'biber not found on PATH; only projects using biblatex with backend=biber need it',
    });
    expect(
      (await check(missing).validateBibliographyBackend('bibtex', undefined, copy)).detail,
    ).toBe('bibtex not found on PATH; only projects using \\bibliography with BibTeX need it');
    const failing = new FakeProcessRunner().when(['biber', '--version'], {
      exitCode: 2,
      stderr: 'boom\n',
    });
    expect(await check(failing).validateBibliographyBackend('biber', undefined, copy)).toEqual({
      found: false,
      detail: 'biber --version failed: boom',
    });
    const fine = new FakeProcessRunner().when(['biber', '--version'], {
      stdout: 'biber version: 2.21\n',
    });
    expect(await check(fine).validateBibliographyBackend('biber', undefined, copy)).toEqual({
      found: true,
      detail: 'biber version: 2.21',
    });
    const silent = new FakeProcessRunner().when(['biber', '--version'], { exitCode: 0 });
    expect((await check(silent).validateBibliographyBackend('biber', undefined, copy)).detail).toBe(
      'biber did not respond',
    );
  });

  it('validateBibliographyBackend runs the thin copy for a lipo failure', async () => {
    const runner = new FakeProcessRunner().when(['biber', '--version'], {
      exitCode: 2,
      stderr: LIPO_STDERR,
    });
    const ready = {
      prepare: () => Promise.resolve({ kind: 'ready', dir: '/cache/biber/abc' }),
    } as never;
    const found = await check(runner).validateBibliographyBackend('biber', '/usr/bin', ready);
    expect(found.found).toBe(true);
    expect(found.detail).toContain('thin copy at /cache/biber/abc/biber');
    const unavailable = {
      prepare: () => Promise.resolve({ kind: 'unavailable', reason: 'no lipo' }),
    } as never;
    const notFound = await check(runner).validateBibliographyBackend(
      'biber',
      '/usr/bin',
      unavailable,
    );
    expect(notFound.found).toBe(false);
    expect(notFound.detail).toContain('Acadus could not work around it: no lipo.');
  });

  it('resolveToolchainSignature', async () => {
    const runner = new FakeProcessRunner()
      .when(['latexmk', '--version'], { stdout: `${LATEXMK_VERSION}\nsecond\n` })
      .when(['pdflatex', '--version'], { exitCode: 1 });
    expect(await check(runner).resolveToolchainSignature('latexmk')).toBe(
      `latexmk:${LATEXMK_VERSION}`,
    );
    expect(await check(runner).resolveToolchainSignature('pdflatex')).toBe('pdflatex:unavailable');
    expect(await check(runner).resolveToolchainSignature('xelatex')).toBe('xelatex:unavailable');
  });

  it('installUrl by platform', () => {
    expect(latexInstallUrl('darwin')).toBe('https://tug.org/mactex/');
    expect(latexInstallUrl('win32')).toBe('https://miktex.org/download');
    expect(latexInstallUrl('linux')).toBe('https://tug.org/texlive/');
  });
});

describe('style files (MAN-12 to MAN-14)', () => {
  const setup = () => compileSetup({ respond: () => ({ stdout: PDF_WRITTEN }) });

  it('copies a missing style file byte for byte', async () => {
    const s = await setup();
    await s.service.ensureStyPresent('/project/paper', 'acadus-values.sty');
    expect(await s.platform.fs.readText('/project/paper/acadus-values.sty')).toBe(
      await s.platform.resources.readText('latex/acadus-values.sty'),
    );
  });

  it('replaces a copy whose version line differs, and leaves a current one alone', async () => {
    const s = await setup();
    await s.platform.fs.writeFile(
      '/project/paper/acadus.sty',
      '%% Version 0.0.1, 2020-01-01\nold\n',
    );
    await s.service.ensureStyPresent('/project/paper', 'acadus.sty');
    const bundled = await s.platform.resources.readText('latex/acadus.sty');
    expect(await s.platform.fs.readText('/project/paper/acadus.sty')).toBe(bundled);

    s.platform.fs.touch('/project/paper/acadus.sty', 123);
    s.platform.fs.writes.length = 0;
    await s.service.ensureStyPresent('/project/paper', 'acadus.sty');
    expect(s.platform.fs.writes).toEqual([]);
    expect((await s.platform.fs.stat('/project/paper/acadus.sty'))!.mtimeMs).toBe(123);
  });

  it('compares only the first line with ProvidesPackage or Version among the first ten lines', async () => {
    const s = await setup();
    const bundled = await s.platform.resources.readText('latex/acadus.sty');
    const firstTen = bundled.split(/\r\n|\r|\n/).slice(0, 10);
    const versionLine = firstTen.find(
      (l) => l.includes('ProvidesPackage') || l.includes('Version'),
    );
    expect(versionLine).toMatch(/Version/);
    // A change elsewhere in the file does not refresh the copy.
    const edited = `${bundled}\n%% edited by the user\n`;
    await s.platform.fs.writeFile('/project/paper/acadus.sty', edited);
    await s.service.ensureStyPresent('/project/paper', 'acadus.sty');
    expect(await s.platform.fs.readText('/project/paper/acadus.sty')).toBe(edited);
  });

  it('a failure to copy is logged and does not stop the compile', async () => {
    const s = await setup();
    s.platform.fs.failNext('writeFile');
    s.platform.fs.failNext('writeFile');
    const result = await compile(s);
    expect(result.exitCode).toBe(0);
    expect(s.engineCalls).toHaveLength(1);
    expect(
      s.platform.log.entries.filter((e) => /Could not ensure/.test(String(e.message))),
    ).toHaveLength(2);
  });

  it('the bundled files are the plugin files (the alias requires the package)', async () => {
    const s = await setup();
    expect(await s.platform.resources.readText('latex/acadus-values.sty')).toContain(
      '\\RequirePackage{acadus}',
    );
    const sty = await s.platform.resources.readText('latex/acadus.sty');
    expect(sty).toContain('\\acadusvalue');
    expect(sty).toContain('\\ProvidesPackage{acadus}');
  });
});
