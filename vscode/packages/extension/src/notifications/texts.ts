import {
  ACADUS_EXP_MISSING,
  type CompilationResult,
  compileErrors,
  compileSucceeded,
  failureSummary,
  type NotifyAction,
  type NotifyOptions,
  type PropagationResult,
} from '@acadus/core';

/**
 * The texts and buttons of the notifications that the extension shell owns (parity items XC-01 to XC-14,
 * XC-24, RWR-11). Pure functions: they return the options for `Prompts.notify` and do nothing else, so the
 * wording is tested without an editor.
 *
 * Adaptations of the Kotlin texts: the plugin's `Settings > Tools > Acadus` becomes the name of the VS Code
 * setting or `Acadus: <command>`, "plugin" becomes "Acadus", and "tab" becomes "view". Titles are plain
 * sentences without a trailing period. Text that comes from files or tools passes through unchanged.
 */

/** Every action id that a notification of this module can resolve with. */
export type NotificationActionId =
  | 'open-stderr'
  | 'open-problem-file'
  | 'open-settings'
  | 'install-acadus-exp'
  | 'use-built-in-runner'
  | 'propagate-from-outputs'
  | 'generate-now'
  | 'dismiss-for-project'
  | 'connect-overleaf'
  | 'open-pdf'
  | 'show-log'
  | 'pull-overleaf'
  | 'open-settings-page'
  | 'show-rule'
  | 'dismiss-claims'
  | 'review-rules'
  | 'suggest-wording';

export type Notice = NotifyOptions<NotificationActionId>;

function action(id: NotificationActionId, label: string): NotifyAction<NotificationActionId> {
  return { id, label };
}

export const OPEN_SETTINGS_ACTION = action('open-settings', 'Open Acadus Settings');

/** `1 producer`, `2 producers`. */
export function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

/**
 * The plain text of a string that carries the simple HTML of the plugin's notifications: `<br>` becomes a
 * line break, other tags are dropped, and the three escapes of XML text are decoded.
 */
export function plainText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** The last segment of a path with `/` or `\`. */
export function fileName(path: string): string {
  return (
    path
      .split(/[\\/]/)
      .filter((part) => part.length > 0)
      .pop() ?? path
  );
}

// XC-08

export function acadusExpMissing(): Notice {
  return {
    level: 'error',
    message: 'acadus-exp is not installed',
    detail:
      "Nothing was run. Acadus looked on PATH, in ~/.local/bin and in the project's .venv/bin.",
    // Short labels: a toast gives its buttons one row, and VS Code cuts longer ones off.
    actions: [
      action('install-acadus-exp', 'Install'),
      action('use-built-in-runner', 'Use built-in runner'),
      action('open-settings', 'Settings'),
    ],
  };
}

// XC-02

export interface RunFailureOptions {
  /** The execution timeout in seconds, for the timeout title. */
  timeoutSeconds: number;
}

/** True when the producer did not run to a clean exit: the cases of XC-02. */
export function isFailedRun(result: PropagationResult): boolean {
  const run = result.executed;
  return (
    Boolean(result.notRunReason) ||
    run.exitCode !== 0 ||
    run.timedOut === true ||
    run.cancelled === true ||
    Boolean(run.failureCode)
  );
}

/**
 * The notification for one producer that did not succeed, or `undefined` when it did. The cases are checked
 * in this order: a producer that was not run because of an upstream failure, a missing acadus-exp (XC-08),
 * a cancelled run, a timeout, a run that never started, any other failure. `Open stderr` is offered whenever
 * the run left a stderr file.
 */
export function runFailure(
  result: PropagationResult,
  options: RunFailureOptions,
): Notice | undefined {
  if (!isFailedRun(result)) return undefined;
  const id = result.producerId;
  const run = result.executed;
  const open = run.stderrFilePath ? [action('open-stderr', 'Open stderr')] : [];
  if (result.notRunReason) {
    return {
      level: 'warning',
      message: `${id} was not run`,
      detail: result.notRunReason,
      actions: open,
    };
  }
  if (run.failureCode === ACADUS_EXP_MISSING) return acadusExpMissing();
  if (run.cancelled) return { level: 'info', message: `${id} was cancelled`, actions: open };
  if (run.timedOut) {
    return {
      level: 'error',
      message: `${id} timed out after ${options.timeoutSeconds} s`,
      detail:
        'Raise acadus.execution.timeoutSeconds in the Settings editor if the script needs longer.',
      actions: open,
    };
  }
  if (run.failureCode && !run.runId) {
    return {
      level: 'error',
      message: `${id} was not run`,
      ...(run.stderr ? { detail: run.stderr } : {}),
      actions: open,
    };
  }
  return {
    level: 'error',
    message: `${id} failed (exit ${run.exitCode})`,
    ...(run.stderrFilePath ? { detail: 'See stderr for details' } : {}),
    actions: open,
  };
}

/**
 * The failed results of a regeneration that get a notification of their own: one per distinct text. When
 * acadus-exp is missing every producer fails the same way, and one notification says it.
 */
export function distinctFailures(
  results: readonly PropagationResult[],
  options: RunFailureOptions,
): PropagationResult[] {
  const seen = new Set<string>();
  return results.filter((result) => {
    const notice = runFailure(result, options);
    if (!notice) return false;
    const key = `${notice.level}\u0000${notice.message}\u0000${notice.detail ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Whether the summary of a regeneration is worth a notification next to failure notifications: always when
 * nothing failed, otherwise only when the successful producers changed an artifact or proposed a rewrite.
 * "Regenerated 1 producer, 0 artifacts updated" next to "train failed" reads as a contradiction.
 */
export function showRunSummary(counts: RunCounts, failures: number): boolean {
  if (counts.producers === 0) return false;
  return failures === 0 || counts.artifacts > 0 || counts.rewrites > 0;
}

// XC-03

export interface RunCounts {
  /** Producers that ran successfully. */
  producers: number;
  /** Artifacts whose content changed. */
  artifacts: number;
  /** Rewrites proposed. */
  rewrites: number;
  /** Passages the rewrite backend was asked about. */
  rewriteAttempts: number;
}

/** The counts for a summary from the results of a regeneration. */
export function countRun(results: readonly PropagationResult[]): RunCounts {
  const ok = results.filter((result) => !isFailedRun(result));
  return {
    producers: ok.length,
    artifacts: ok.reduce((sum, r) => sum + r.updatedArtifacts.filter((a) => a.changed).length, 0),
    rewrites: ok.reduce((sum, r) => sum + r.proposedRewrites.length, 0),
    rewriteAttempts: ok.reduce((sum, r) => sum + r.rewriteAttempts, 0),
  };
}

/**
 * `Regenerated N producers, M artifacts updated`, then `, K rewrites proposed`, or, when the rewrite backend
 * ran and proposed nothing, `, AI rewrite checked J passages, no wording change needed`. Initialize Research
 * Project does not use it: the Kotlin plugin reused this text there and reported "Regenerated 0 producers",
 * which decision L1 fixes with {@link projectInitialized}.
 */
export function runSuccess(counts: RunCounts): Notice {
  let message = `Regenerated ${count(counts.producers, 'producer')}, ${count(counts.artifacts, 'artifact')} updated`;
  if (counts.rewrites > 0) {
    message += `, ${count(counts.rewrites, 'rewrite')} proposed`;
  } else if (counts.rewriteAttempts > 0) {
    message += `, AI rewrite checked ${count(counts.rewriteAttempts, 'passage')}, no wording change needed`;
  }
  return { level: 'info', message };
}

/**
 * The result of Initialize Research Project (parity items ACT-01, XC-24): what was created and what already
 * existed. Replaces the Kotlin plugin's "Regenerated 0 producers" message (decision L1).
 */
export function projectInitialized(created: number, skipped: number): Notice {
  if (created === 0) {
    return {
      level: 'info',
      message: 'Nothing to create',
      detail:
        skipped > 0
          ? `${count(skipped, 'item')} already existed. Nothing was overwritten.`
          : 'The project is already set up.',
    };
  }
  const parts = [`Created ${count(created, 'item')}.`];
  if (skipped > 0) parts.push(`Skipped ${count(skipped, 'existing item')}.`);
  return { level: 'info', message: 'Project initialized', detail: parts.join(' ') };
}

// MAN-47, XC-15

/**
 * The notification for the end of a compile. `compiled successfully` with `Open PDF`; a PDF produced with a
 * non-zero exit code is a warning that names the first error; no PDF, or a failed bibliography step, is an
 * error with the one-line reason and `Show log`. `hasPdf` decides whether `Open PDF` is offered.
 */
export function compileResult(result: CompilationResult, hasPdf: boolean): Notice {
  const openPdf = hasPdf ? [action('open-pdf', 'Open PDF')] : [];
  if (!compileSucceeded(result)) {
    return {
      level: 'error',
      message: 'LaTeX compilation failed',
      detail: failureSummary(result),
      actions: [action('show-log', 'Show log'), ...openPdf],
    };
  }
  if (result.exitCode === 0) {
    return { level: 'info', message: 'LaTeX compiled successfully', actions: openPdf };
  }
  const errors = compileErrors(result);
  const first = errors[0];
  const firstText = first
    ? (first.line === null || first.line === undefined ? '' : `Line ${first.line}: `) +
      first.message
    : 'LaTeX errors (PDF still produced)';
  return {
    level: 'warning',
    message: `LaTeX compiled with errors${errors.length > 1 ? ` (${errors.length} errors)` : ''}, PDF updated`,
    detail: firstText,
    actions: openPdf,
  };
}

// XC-04

export interface ProjectProblem {
  message: string;
  /** Path of the file the problem is about, absolute or relative to the project. */
  path?: string | null;
}

/** Most problems listed in the notification. */
export const MAX_LISTED_PROBLEMS = 5;

/** The first problem that names a file, which the `Open <file>` button opens. */
export function firstProblemWithFile(
  problems: readonly ProjectProblem[],
): (ProjectProblem & { path: string }) | undefined {
  for (const problem of problems) {
    if (problem.path) return { ...problem, path: problem.path };
  }
  return undefined;
}

/** A warning that lists the first five problems of the project setup. */
export function graphProblems(problems: readonly ProjectProblem[]): Notice {
  const listed = problems.slice(0, MAX_LISTED_PROBLEMS).map((p) => p.message);
  const more = problems.length - listed.length;
  if (more > 0) listed.push(`and ${more} more`);
  const withFile = firstProblemWithFile(problems);
  return {
    level: 'warning',
    message: `Acadus found ${count(problems.length, 'problem')} in the project setup`,
    detail: listed.join('\n'),
    actions: withFile ? [action('open-problem-file', `Open ${fileName(withFile.path)}`)] : [],
  };
}

// XC-06, RWR-11

export function rewriteSkipped(reason: string): Notice {
  return { level: 'warning', message: `Rewrite skipped: ${reason}` };
}

/** Most broken claims listed in the notification. */
export const MAX_LISTED_RULES = 5;

/** The claims of the text that the new values contradict. */
export function claimsBroken(
  rules: readonly { file: string; line: number; rule: string }[],
): Notice {
  const listed = rules
    .slice(0, MAX_LISTED_RULES)
    .map((rule) => `${rule.file}:${rule.line}  ${rule.rule}`);
  const more = rules.length - listed.length;
  if (more > 0) listed.push(`and ${more} more`);
  return {
    level: 'warning',
    message: `${count(rules.length, 'claim')} in the text no longer ${rules.length === 1 ? 'holds' : 'hold'}`,
    detail: listed.join('\n'),
    actions: [action('show-rule', 'Show'), action('suggest-wording', 'Suggest Wording')],
  };
}

function listed(claims: readonly { file: string; line: number; claim: string }[]): string {
  const lines = claims
    .slice(0, MAX_LISTED_RULES)
    .map((claim) => `${claim.file}:${claim.line}  ${claim.claim}`);
  const more = claims.length - lines.length;
  if (more > 0) lines.push(`and ${more} more`);
  return lines.join('\n');
}

export function claimsDoubted(
  claims: readonly { file: string; line: number; claim: string }[],
): Notice {
  return {
    level: 'warning',
    message: `The model calls ${count(claims.length, 'claim')} in the text false, and no rule can test ${claims.length === 1 ? 'it' : 'them'}`,
    detail: listed(claims),
    actions: [action('show-rule', 'Show'), action('dismiss-claims', 'Dismiss')],
  };
}

export function rulesProposed(
  findings: readonly { file: string; line: number; claim: string }[],
): Notice {
  return {
    level: 'info',
    message: `Check Text found ${count(findings.length, 'claim')} to review`,
    detail: listed(findings),
    actions: [action('review-rules', 'Review')],
  };
}

// XC-07

export function runExported(relativePath: string): Notice {
  return { level: 'info', message: 'Run exported for acadus-kb', detail: relativePath };
}

export function runNotExported(reason: string): Notice {
  return { level: 'warning', message: 'Run not exported', detail: reason };
}

// XC-10

export function builtInRunnerSelected(): Notice {
  return {
    level: 'info',
    message: 'The built-in runner is selected for this project',
    detail:
      'It runs Python scripts on this machine. Set acadus.runner.kind to acadus-exp in the Settings editor to switch back.',
    actions: [OPEN_SETTINGS_ACTION],
  };
}

// XC-11

export type ResumedRunOutcome = 'lost-contact' | 'finished' | 'cancelled' | 'lost' | 'failed';

export interface ResumedRun {
  runId: string;
  outcome: ResumedRunOutcome;
  /** The reason for `lost-contact` and `failed`. */
  reason?: string;
  exitCode?: number | null;
  /** The producer of the run, for the propagate button of a finished run. */
  producerId?: string | null;
}

/** The notification for a run that no regeneration was waiting for: found again after a restart, or started from a terminal. */
export function resumedRunEnded(run: ResumedRun): Notice {
  const id = run.runId;
  switch (run.outcome) {
    case 'lost-contact':
      return {
        level: 'warning',
        message: `Lost contact with run ${id}`,
        detail: `${run.reason ?? 'The watch stopped'}. The run was left as it is; Refresh Run Status in the Runs view shows where it stands.`,
      };
    case 'finished':
      return {
        level: 'info',
        message: `Run ${id} finished`,
        detail: 'Its outputs are in the project. Propagate them to update the manuscript.',
        actions: run.producerId
          ? [action('propagate-from-outputs', 'Propagate from Current Outputs')]
          : [],
      };
    case 'cancelled':
      return { level: 'info', message: `Run ${id} was cancelled` };
    case 'lost':
      return {
        level: 'warning',
        message: `Run ${id} is lost`,
        detail: 'Its job is gone without a result.',
      };
    case 'failed':
      return {
        level: 'error',
        message:
          run.exitCode === undefined || run.exitCode === null
            ? `Run ${id} failed`
            : `Run ${id} failed (exit ${run.exitCode})`,
        ...(run.reason ? { detail: run.reason } : {}),
      };
  }
}

// XC-14

export function missingValuesFile(path: string): Notice {
  return {
    level: 'warning',
    message: 'Acadus values file not generated yet',
    detail: `Your manuscript references \\acadusvalue{...}, but ${path} doesn't exist, so those references show as placeholders. Run propagation to generate it.`,
    actions: [
      action('generate-now', 'Generate Now'),
      action('dismiss-for-project', "Don't ask for this project"),
    ],
  };
}

// XC-24

export function overleafNotConnected(): Notice {
  return {
    level: 'warning',
    message: 'Connect to Overleaf first (Acadus: Connect to Overleaf).',
    actions: [action('connect-overleaf', 'Connect to Overleaf…')],
  };
}
