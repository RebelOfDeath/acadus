import { describe, expect, it } from 'vitest';
import {
  type AcadusWorkspace,
  type CompilationResult,
  LaTeXCompilationServiceKey,
  type LatexDiagnostic,
} from '@acadus/core';
import { createTestWorkspace, ScriptedPrompts, RecordingLogger } from '@acadus/core/testing';
import { groupDiagnostics, logPathOf } from '../../../src/latex/compileDiagnostics';
import { CompileHub, observingCompilation } from '../../../src/latex/CompileHub';
import { Notifications, notificationTexts } from '../../../src/notifications';

const diagnostic = (
  file: string,
  line: number,
  message: string,
  severity: 'error' | 'warning' = 'error',
): LatexDiagnostic => ({ file, line, message, severity });

describe('groupDiagnostics', () => {
  it('groups by file, orders by line and drops repeats', () => {
    const grouped = groupDiagnostics([
      diagnostic('/p/b.tex', 9, 'Late'),
      diagnostic('/p/a.tex', 3, 'Undefined control sequence.'),
      diagnostic('/p/a.tex', 3, 'Undefined control sequence.'),
      diagnostic('/p/a.tex', 1, 'Overfull', 'warning'),
    ]);
    expect([...grouped.keys()]).toEqual(['/p/b.tex', '/p/a.tex']);
    expect(grouped.get('/p/a.tex')).toEqual([
      { severity: 'warning', message: 'Overfull', line: 1 },
      { severity: 'error', message: 'Undefined control sequence.', line: 3 },
    ]);
  });

  it('keeps the same message on different lines and severities apart', () => {
    const grouped = groupDiagnostics([
      diagnostic('/p/a.tex', 1, 'x'),
      diagnostic('/p/a.tex', 2, 'x'),
      diagnostic('/p/a.tex', 2, 'x', 'warning'),
    ]);
    expect(grouped.get('/p/a.tex')).toHaveLength(3);
  });

  it('drops entries without a usable line or file, and accepts none', () => {
    expect(
      groupDiagnostics([
        diagnostic('/p/a.tex', 0, 'zero'),
        diagnostic('/p/a.tex', -2, 'negative'),
        diagnostic('/p/a.tex', 1.5, 'fraction'),
        diagnostic('', 3, 'no file'),
      ]).size,
    ).toBe(0);
    expect(groupDiagnostics(undefined).size).toBe(0);
  });
});

describe('logPathOf', () => {
  it('replaces the extension of the root document', () => {
    expect(logPathOf('/p/paper/main.tex')).toBe('/p/paper/main.log');
    expect(logPathOf('/p/Main.TEX')).toBe('/p/Main.log');
    expect(logPathOf('/p/noext')).toBe('/p/noext.log');
    expect(logPathOf('')).toBeNull();
  });
});

describe('observingCompilation', () => {
  function build() {
    const hub = new CompileHub();
    const calls: unknown[][] = [];
    const result: CompilationResult = {
      exitCode: 0,
      logEntries: [],
      stdout: '',
      stderr: '',
      durationMs: 1,
    };
    class FakeCompile {
      compileFile(...args: unknown[]) {
        calls.push(args);
        return Promise.resolve(result);
      }
      compile() {
        return this.compileFile('main.tex', '/p');
      }
    }
    const { workspace } = createTestWorkspace({
      registrations: [
        observingCompilation((registry) => {
          registry.register(LaTeXCompilationServiceKey, () => new FakeCompile() as never);
        }, hub),
      ],
    });
    return { hub, calls, result, workspace };
  }

  it('publishes the result of every compile and passes the arguments through', async () => {
    const { hub, calls, result, workspace } = build();
    const seen: [AcadusWorkspace, CompilationResult][] = [];
    hub.onResult((w, r) => seen.push([w, r]));
    const service = workspace.get(LaTeXCompilationServiceKey);
    expect(await service.compileFile('main.tex', '/p', {} as never)).toBe(result);
    expect(calls[0]).toEqual(['main.tex', '/p', {}]);
    await service.compile({} as never);
    expect(seen).toHaveLength(2);
    expect(seen[0]?.[0]).toBe(workspace);
    expect(hub.lastResult(workspace)).toBe(result);
  });

  it('leaves other services alone, and a failing listener does not break the compile', async () => {
    const { hub, workspace, result } = build();
    hub.onResult(() => {
      throw new Error('listener broke');
    });
    const later: CompilationResult[] = [];
    hub.onResult((_w, r) => later.push(r));
    expect(await workspace.get(LaTeXCompilationServiceKey).compileFile('a', 'b', {} as never)).toBe(
      result,
    );
    expect(later).toEqual([result]);
  });

  it('stops delivering after a listener is disposed', async () => {
    const { hub, workspace } = build();
    const seen: unknown[] = [];
    const handle = hub.onResult((_w, r) => seen.push(r));
    handle.dispose();
    await workspace.get(LaTeXCompilationServiceKey).compileFile('a', 'b', {} as never);
    expect(seen).toEqual([]);
  });
});

function compiled(partial: Partial<CompilationResult>): CompilationResult {
  return { exitCode: 0, logEntries: [], stdout: '', stderr: '', durationMs: 1, ...partial };
}

describe('compileResult notice (MAN-47)', () => {
  const { compileResult } = notificationTexts;

  it('says that the compile succeeded, with Open PDF', () => {
    expect(compileResult(compiled({}), true)).toEqual({
      level: 'info',
      message: 'LaTeX compiled successfully',
      actions: [{ id: 'open-pdf', label: 'Open PDF' }],
    });
    expect(compileResult(compiled({}), false).actions).toEqual([]);
  });

  it('warns when a PDF was produced with errors, naming the first one and counting more than one', () => {
    const one = compileResult(
      compiled({
        exitCode: 1,
        stdout: 'Output written on main.pdf',
        logEntries: [{ severity: 'ERROR', message: 'Undefined control sequence.', line: 4 }],
      }),
      true,
    );
    expect(one).toMatchObject({
      level: 'warning',
      message: 'LaTeX compiled with errors, PDF updated',
      detail: 'Line 4: Undefined control sequence.',
    });
    const many = compileResult(
      compiled({
        exitCode: 1,
        stdout: 'Output written on main.pdf',
        logEntries: [
          { severity: 'ERROR', message: 'a' },
          { severity: 'ERROR', message: 'b' },
        ],
      }),
      true,
    );
    expect(many.message).toBe('LaTeX compiled with errors (2 errors), PDF updated');
    expect(many.detail).toBe('a');
    expect(
      compileResult(compiled({ exitCode: 1, stdout: 'Output written on x' }), true).detail,
    ).toBe('LaTeX errors (PDF still produced)');
  });

  it('reports a failed compile with the one-line reason and Show log', () => {
    const notice = compileResult(
      compiled({
        exitCode: 1,
        logEntries: [{ severity: 'ERROR', message: 'Missing $ inserted.', line: 7 }],
      }),
      false,
    );
    expect(notice).toMatchObject({
      level: 'error',
      message: 'LaTeX compilation failed',
      detail: 'Line 7: Missing $ inserted.',
    });
    expect(notice.actions?.map((a) => a.id)).toEqual(['show-log']);
  });

  it('counts a failed bibliography step, a timeout and a cancel as failures', () => {
    const bib = compileResult(compiled({ exitCode: 0, bibliographyFailure: 'biber failed' }), true);
    expect(bib.level).toBe('error');
    expect(bib.actions?.map((a) => a.id)).toEqual(['show-log', 'open-pdf']);
    expect(
      compileResult(compiled({ exitCode: -1, timedOut: true, timeoutSeconds: 30 }), false).detail,
    ).toBe('LaTeX timed out after 30 seconds');
    expect(compileResult(compiled({ exitCode: -1, cancelled: true }), false).detail).toBe(
      'LaTeX compilation was cancelled',
    );
  });
});

describe('Notifications.compileResult', () => {
  function create() {
    const prompts = new ScriptedPrompts();
    const commands: { id: string; args: unknown[] }[] = [];
    const opened: string[] = [];
    const log = new RecordingLogger();
    const notifications = new Notifications({
      prompts,
      log,
      runCommand: (id, ...args) => {
        commands.push({ id, args });
        return Promise.resolve(undefined);
      },
      openFile: (file) => {
        opened.push(file);
        return Promise.resolve();
      },
    });
    return { prompts, commands, opened, log, notifications };
  }

  it('opens the PDF viewer for Open PDF and the log for Show log', async () => {
    const { prompts, commands, opened, notifications } = create();
    prompts.willNotify('open-pdf');
    await notifications.compileResult(compiled({}), {
      pdfPath: '/p/main.pdf',
      logPath: '/p/main.log',
    });
    expect(commands).toEqual([{ id: 'acadus.openPdfPreview', args: ['/p/main.pdf'] }]);
    prompts.willNotify('show-log');
    await notifications.compileResult(compiled({ exitCode: 1 }), {
      pdfPath: null,
      logPath: '/p/main.log',
    });
    expect(opened).toEqual(['/p/main.log']);
  });

  it('writes every result to the log and shows at most one notification while one is unanswered', async () => {
    const { prompts, log, notifications } = create();
    let release: (value: undefined) => void = () => undefined;
    prompts.willNotify(() => undefined);
    // The first notification stays open until released.
    const originalNotify = prompts.notify.bind(prompts);
    let calls = 0;
    prompts.notify = (options: never) => {
      calls += 1;
      return calls === 1
        ? new Promise((resolve) => (release = resolve as typeof release))
        : originalNotify(options);
    };
    const first = notifications.compileResult(compiled({}), { pdfPath: null, logPath: null });
    await notifications.compileResult(compiled({ exitCode: 1 }), { pdfPath: null, logPath: null });
    expect(calls).toBe(1);
    expect(log.entries.length).toBe(2);
    release(undefined);
    await first;
    prompts.willNotify(undefined);
    await notifications.compileResult(compiled({}), { pdfPath: null, logPath: null });
    expect(calls).toBe(2);
  });
});
