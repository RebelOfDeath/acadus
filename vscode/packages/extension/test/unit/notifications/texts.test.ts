import { describe, expect, it } from 'vitest';
import { ACADUS_EXP_MISSING, type ExecutionResult, type PropagationResult } from '@acadus/core';
import {
  acadusExpMissing,
  builtInRunnerSelected,
  count,
  countRun,
  fileName,
  graphProblems,
  missingValuesFile,
  overleafNotConnected,
  plainText,
  resumedRunEnded,
  rewriteSkipped,
  runExported,
  runFailure,
  runNotExported,
  projectInitialized,
  runSuccess,
  showRunSummary,
  distinctFailures,
} from '../../../src/notifications/texts';

function result(
  id: string,
  run: Partial<ExecutionResult> = {},
  rest: Partial<PropagationResult> = {},
): PropagationResult {
  return {
    producerId: id,
    executed: { exitCode: 0, stdout: '', stderr: '', durationMs: 5, ...run },
    updatedArtifacts: [],
    proposedRewrites: [],
    rewriteAttempts: 0,
    ...rest,
  };
}

const OPTIONS = { timeoutSeconds: 300 };

describe('run failure (XC-02)', () => {
  it('says nothing for a producer that succeeded', () => {
    expect(runFailure(result('train'), OPTIONS)).toBeUndefined();
  });

  it('warns that a producer was not run because of an upstream failure, with the reason', () => {
    const notice = runFailure(result('plot', {}, { notRunReason: 'train failed' }), OPTIONS);
    expect(notice).toMatchObject({
      level: 'warning',
      message: 'plot was not run',
      detail: 'train failed',
    });
  });

  it('puts the not-run case before every other case', () => {
    const notice = runFailure(
      result('plot', { exitCode: 1, timedOut: true }, { notRunReason: 'train was cancelled' }),
      OPTIONS,
    );
    expect(notice?.message).toBe('plot was not run');
  });

  it('informs about a cancelled run', () => {
    const notice = runFailure(result('train', { cancelled: true, exitCode: -1 }), OPTIONS);
    expect(notice).toMatchObject({ level: 'info', message: 'train was cancelled' });
  });

  it('names the timeout and the VS Code setting for a timed out run', () => {
    const notice = runFailure(result('train', { timedOut: true, exitCode: -1 }), {
      timeoutSeconds: 1,
    });
    expect(notice).toMatchObject({
      level: 'error',
      message: 'train timed out after 1 s',
      detail:
        'Raise acadus.execution.timeoutSeconds in the Settings editor if the script needs longer.',
    });
  });

  it('reports a run that never started with stderr as the body', () => {
    const notice = runFailure(
      result('train', { exitCode: -1, failureCode: 'spawn-failed', stderr: 'no python' }),
      OPTIONS,
    );
    expect(notice).toMatchObject({
      level: 'error',
      message: 'train was not run',
      detail: 'no python',
    });
  });

  it('leaves out the body of a run that never started when stderr is empty', () => {
    const notice = runFailure(result('train', { exitCode: -1, failureCode: 'x' }), OPTIONS);
    expect(notice?.detail).toBeUndefined();
  });

  it('reports the exit code and offers stderr when a file exists', () => {
    const notice = runFailure(
      result('train', { exitCode: 3, runId: 'r1', stderrFilePath: '/p/.acadus/runs/r1.err' }),
      OPTIONS,
    );
    expect(notice).toMatchObject({
      level: 'error',
      message: 'train failed (exit 3)',
      detail: 'See stderr for details',
      actions: [{ id: 'open-stderr', label: 'Open stderr' }],
    });
  });

  it('offers no stderr action and no body when the run left no stderr file', () => {
    const notice = runFailure(result('train', { exitCode: 1, runId: 'r1' }), OPTIONS);
    expect(notice?.actions).toEqual([]);
    expect(notice?.detail).toBeUndefined();
  });

  it('shows the missing acadus-exp notification for its failure code', () => {
    const notice = runFailure(
      result('train', { exitCode: -1, failureCode: ACADUS_EXP_MISSING }),
      OPTIONS,
    );
    expect(notice).toEqual(acadusExpMissing());
  });

  it('keeps unicode and spaces in producer ids', () => {
    const notice = runFailure(result('Trainings läufe 1', { exitCode: 2, runId: 'r' }), OPTIONS);
    expect(notice?.message).toBe('Trainings läufe 1 failed (exit 2)');
  });
});

describe('acadus-exp missing (XC-08)', () => {
  it('is an error with the three buttons in order', () => {
    const notice = acadusExpMissing();
    expect(notice.level).toBe('error');
    expect(notice.message).toBe('acadus-exp is not installed');
    expect(notice.detail).toBe(
      "Nothing was run. Acadus looked on PATH, in ~/.local/bin and in the project's .venv/bin.",
    );
    expect(notice.actions?.map((a) => a.label)).toEqual([
      'Install',
      'Use built-in runner',
      'Settings',
    ]);
  });
});

describe('run success summary (XC-03)', () => {
  const counts = (producers: number, artifacts: number, rewrites = 0, rewriteAttempts = 0) => ({
    producers,
    artifacts,
    rewrites,
    rewriteAttempts,
  });

  it('is shown next to failures only when it reports a change', () => {
    expect(showRunSummary(counts(1, 0), 0)).toBe(true);
    expect(showRunSummary(counts(1, 0), 1)).toBe(false);
    expect(showRunSummary(counts(1, 2), 1)).toBe(true);
    expect(showRunSummary(counts(1, 0, 1), 1)).toBe(true);
    expect(showRunSummary(counts(0, 0), 0)).toBe(false);
  });

  it('keeps one failure per distinct notification text', () => {
    const missing = { failureCode: ACADUS_EXP_MISSING };
    const kept = distinctFailures(
      [result('a', missing), result('b', missing), result('c', { exitCode: 2 }), result('d')],
      { timeoutSeconds: 5 },
    );
    expect(kept.map((r) => r.producerId)).toEqual(['a', 'c']);
  });

  it('uses singular and plural forms', () => {
    expect(runSuccess(counts(1, 2)).message).toBe('Regenerated 1 producer, 2 artifacts updated');
    expect(runSuccess(counts(2, 1)).message).toBe('Regenerated 2 producers, 1 artifact updated');
    expect(runSuccess(counts(1, 0)).message).toBe('Regenerated 1 producer, 0 artifacts updated');
  });

  it('appends the proposed rewrites', () => {
    expect(runSuccess(counts(1, 2, 1, 3)).message).toBe(
      'Regenerated 1 producer, 2 artifacts updated, 1 rewrite proposed',
    );
    expect(runSuccess(counts(1, 2, 4, 4)).message).toBe(
      'Regenerated 1 producer, 2 artifacts updated, 4 rewrites proposed',
    );
  });

  it('says what the AI rewrite checked when it proposed nothing', () => {
    expect(runSuccess(counts(1, 2, 0, 1)).message).toBe(
      'Regenerated 1 producer, 2 artifacts updated, AI rewrite checked 1 passage, no wording change needed',
    );
    expect(runSuccess(counts(1, 2, 0, 5)).message).toContain('checked 5 passages');
  });

  it('reuses the sentence for Initialize Research Project', () => {
    expect(runSuccess(counts(0, 7)).message).toBe('Regenerated 0 producers, 7 artifacts updated');
  });

  it('is an information message without buttons', () => {
    const notice = runSuccess(counts(1, 1));
    expect(notice.level).toBe('info');
    expect(notice.actions).toBeUndefined();
  });

  it('counts only successful producers, changed artifacts and their rewrites', () => {
    const ok = result(
      'a',
      {},
      {
        updatedArtifacts: [
          { artifactId: 'x', oldHash: null, newHash: 'h', changed: true },
          { artifactId: 'y', oldHash: 'h', newHash: 'h', changed: false },
        ],
        rewriteAttempts: 2,
        proposedRewrites: [{} as never],
      },
    );
    const failed = result('b', { exitCode: 1 }, { rewriteAttempts: 9 });
    expect(countRun([ok, failed])).toEqual({
      producers: 1,
      artifacts: 1,
      rewrites: 1,
      rewriteAttempts: 2,
    });
  });
});

describe('graph problems (XC-04)', () => {
  const problems = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ message: `problem ${i + 1}` }));

  it('names one problem in the singular', () => {
    const notice = graphProblems([{ message: 'bad yaml', path: '.acadus/manifest.yaml' }]);
    expect(notice).toMatchObject({
      level: 'warning',
      message: 'Acadus found 1 problem in the project setup',
      detail: 'bad yaml',
      actions: [{ id: 'open-problem-file', label: 'Open manifest.yaml' }],
    });
  });

  it('lists five and counts the rest', () => {
    const notice = graphProblems(problems(7));
    expect(notice.message).toBe('Acadus found 7 problems in the project setup');
    expect(notice.detail).toBe(
      ['problem 1', 'problem 2', 'problem 3', 'problem 4', 'problem 5', 'and 2 more'].join('\n'),
    );
  });

  it('lists exactly five without a "more" line', () => {
    expect(graphProblems(problems(5)).detail?.split('\n')).toHaveLength(5);
  });

  it('opens the first problem that names a file, with Windows and POSIX separators', () => {
    const notice = graphProblems([
      { message: 'a' },
      { message: 'b', path: 'C:\\proj\\my paper\\ü.tex' },
      { message: 'c', path: 'later.tex' },
    ]);
    expect(notice.actions).toEqual([{ id: 'open-problem-file', label: 'Open ü.tex' }]);
  });

  it('offers no button when no problem names a file', () => {
    expect(graphProblems(problems(2)).actions).toEqual([]);
  });
});

describe('rewrite notifications (XC-06)', () => {
  it('names the reason of a skipped rewrite', () => {
    expect(rewriteSkipped('sentence changed since rewrite was proposed')).toEqual({
      level: 'warning',
      message: 'Rewrite skipped: sentence changed since rewrite was proposed',
    });
  });
});

describe('run export (XC-07)', () => {
  it('reports the export path or the refusal', () => {
    expect(runExported('.acadus/exports/r1.json')).toEqual({
      level: 'info',
      message: 'Run exported for acadus-kb',
      detail: '.acadus/exports/r1.json',
    });
    expect(runNotExported('not-finished')).toEqual({
      level: 'warning',
      message: 'Run not exported',
      detail: 'not-finished',
    });
  });
});

describe('built-in runner selected (XC-10)', () => {
  it('names the setting that switches back', () => {
    const notice = builtInRunnerSelected();
    expect(notice.message).toBe('The built-in runner is selected for this project');
    expect(notice.detail).toContain('acadus.runner.kind');
    expect(notice.level).toBe('info');
  });
});

describe('resumed run ended (XC-11)', () => {
  it('warns about lost contact and keeps the run as it is', () => {
    const notice = resumedRunEnded({
      runId: 'r1',
      outcome: 'lost-contact',
      reason: 'Polling stopped',
    });
    expect(notice.level).toBe('warning');
    expect(notice.message).toBe('Lost contact with run r1');
    expect(notice.detail).toBe(
      'Polling stopped. The run was left as it is; Refresh Run Status in the Runs view shows where it stands.',
    );
  });

  it('offers the propagate button only for a finished run with a producer', () => {
    const withProducer = resumedRunEnded({ runId: 'r1', outcome: 'finished', producerId: 'train' });
    expect(withProducer).toMatchObject({
      level: 'info',
      message: 'Run r1 finished',
      detail: 'Its outputs are in the project. Propagate them to update the manuscript.',
      actions: [{ id: 'propagate-from-outputs', label: 'Propagate from Current Outputs' }],
    });
    expect(resumedRunEnded({ runId: 'r1', outcome: 'finished' }).actions).toEqual([]);
    expect(
      resumedRunEnded({ runId: 'r1', outcome: 'cancelled', producerId: 'p' }).actions,
    ).toBeUndefined();
  });

  it('covers cancelled, lost and failed runs', () => {
    expect(resumedRunEnded({ runId: 'r1', outcome: 'cancelled' })).toEqual({
      level: 'info',
      message: 'Run r1 was cancelled',
    });
    expect(resumedRunEnded({ runId: 'r1', outcome: 'lost' })).toEqual({
      level: 'warning',
      message: 'Run r1 is lost',
      detail: 'Its job is gone without a result.',
    });
    expect(
      resumedRunEnded({ runId: 'r1', outcome: 'failed', exitCode: 2, reason: 'ValueError' }),
    ).toEqual({ level: 'error', message: 'Run r1 failed (exit 2)', detail: 'ValueError' });
    expect(resumedRunEnded({ runId: 'r1', outcome: 'failed' }).message).toBe('Run r1 failed');
  });
});

describe('missing values file (XC-14)', () => {
  it('names the file and offers Generate Now and the dismissal', () => {
    const notice = missingValuesFile('acadus-values.tex');
    expect(notice.level).toBe('warning');
    expect(notice.message).toBe('Acadus values file not generated yet');
    expect(notice.detail).toBe(
      "Your manuscript references \\acadusvalue{...}, but acadus-values.tex doesn't exist, so those references show as placeholders. Run propagation to generate it.",
    );
    expect(notice.actions?.map((a) => [a.id, a.label])).toEqual([
      ['generate-now', 'Generate Now'],
      ['dismiss-for-project', "Don't ask for this project"],
    ]);
  });
});

describe('Overleaf not connected (XC-24)', () => {
  it('names the command that connects', () => {
    expect(overleafNotConnected().message).toBe(
      'Connect to Overleaf first (Acadus: Connect to Overleaf).',
    );
  });
});

describe('helpers', () => {
  it('turns the plugin HTML into plain text', () => {
    expect(
      plainText(
        'Pull finished.<br>1 file updated<br/>Run <code>uv tool install x</code> &lt;now&gt;',
      ),
    ).toBe('Pull finished.\n1 file updated\nRun uv tool install x <now>');
  });

  it('counts with plural s', () => {
    expect(count(0, 'run')).toBe('0 runs');
    expect(count(1, 'run')).toBe('1 run');
  });

  it('takes the last segment of a path of either style', () => {
    expect(fileName('a/b/c.tex')).toBe('c.tex');
    expect(fileName('C:\\a\\b c\\d.tex')).toBe('d.tex');
    expect(fileName('plain')).toBe('plain');
  });
});

describe('projectInitialized (decision L1)', () => {
  it('reports what was created and what existed, never a regeneration', () => {
    expect(projectInitialized(4, 0)).toEqual({
      level: 'info',
      message: 'Project initialized',
      detail: 'Created 4 items.',
    });
    expect(projectInitialized(1, 2).detail).toBe('Created 1 item. Skipped 2 existing items.');
    expect(projectInitialized(0, 3)).toMatchObject({
      message: 'Nothing to create',
      detail: '3 items already existed. Nothing was overwritten.',
    });
    expect(projectInitialized(0, 0).detail).toBe('The project is already set up.');
    expect(JSON.stringify(projectInitialized(2, 1))).not.toMatch(/Regenerated/);
  });
});
