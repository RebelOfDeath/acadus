import * as path from 'node:path';
import type {
  CompilationResult,
  Logger,
  Prompts,
  PropagationResult,
  StateStore,
} from '@acadus/core';
import { ProblemAnnouncer } from './ProblemAnnouncer';
import * as texts from './texts';
import type { NotificationActionId, Notice, ProjectProblem, ResumedRun, RunCounts } from './texts';

/** What a notification needs from its surroundings. The shell passes the editor-backed ones. */
export interface NotificationsDeps {
  prompts: Prompts;
  /** Run a command by id, with arguments (`vscode.commands.executeCommand`). */
  runCommand: (id: string, ...args: unknown[]) => PromiseLike<unknown>;
  /** Open a file in an editor, at a 1-based line when given. */
  openFile: (absolutePath: string, line?: number) => PromiseLike<void>;
  log: Logger;
}

type ActionTable = Partial<Record<NotificationActionId, () => PromiseLike<unknown> | void>>;

/**
 * Shows the notifications of the extension shell and runs the action the user clicks (parity items XC-01 to
 * XC-14, XC-24, RWR-11). Every method resolves after the notification was answered and its action ran; a
 * caller that does not need the answer does not await it. An action runs once per click, and a command
 * that fails is logged and does not reject.
 */
export class Notifications {
  private compileNoticeOpen = false;
  private readonly announcers = new Map<string, ProblemAnnouncer>();

  constructor(private readonly deps: NotificationsDeps) {}

  private async show(notice: Notice, actions: ActionTable = {}): Promise<void> {
    const { prompts, log } = this.deps;
    const chosen = await prompts.notify(notice);
    if (chosen === undefined) return;
    const run = actions[chosen];
    if (!run) return;
    try {
      await run();
    } catch (error) {
      log.error(error instanceof Error ? error : `Action ${chosen} failed: ${String(error)}`);
    }
  }

  private command(id: string, ...args: unknown[]): () => PromiseLike<unknown> {
    return () => this.deps.runCommand(id, ...args);
  }

  private readonly openSettings = this.command('acadus.openSettings');

  /** XC-02 and XC-08: one notification for a producer that did not succeed. Nothing when it succeeded. */
  async runFailure(result: PropagationResult, options: texts.RunFailureOptions): Promise<void> {
    const notice = texts.runFailure(result, options);
    if (!notice) return;
    const stderr = result.executed.stderrFilePath;
    await this.show(notice, {
      'open-stderr': stderr ? () => this.deps.openFile(stderr) : undefined,
      'install-acadus-exp': this.command('acadus.installAcadusExp'),
      'use-built-in-runner': this.command('acadus.useBuiltInRunner'),
      'open-settings': this.openSettings,
    });
  }

  /** XC-03: the summary after a regeneration, or `runSuccess` counts for Initialize. */
  async runSuccess(counts: RunCounts): Promise<void> {
    await this.show(texts.runSuccess(counts));
  }

  /**
   * XC-02 and XC-03 for a whole regeneration: one notification per distinct failure, then the summary when
   * one succeeded and the summary says something the failures do not (see {@link texts.showRunSummary}).
   */
  async regenerationFinished(
    results: readonly PropagationResult[],
    options: texts.RunFailureOptions,
  ): Promise<void> {
    const shown: Promise<void>[] = [];
    const failures = texts.distinctFailures(results, options);
    for (const result of failures) shown.push(this.runFailure(result, options));
    const counts = texts.countRun(results);
    if (texts.showRunSummary(counts, failures.length)) shown.push(this.runSuccess(counts));
    await Promise.all(shown);
  }

  /**
   * XC-04: announce graph problems when one of them is new. `projectRoot` keys the memory (one per workspace)
   * and resolves relative problem paths for the `Open <file>` button. Resolves `true` when it showed one.
   */
  async graphProblems(projectRoot: string, problems: readonly ProjectProblem[]): Promise<boolean> {
    let announcer = this.announcers.get(projectRoot);
    if (!announcer) {
      announcer = new ProblemAnnouncer();
      this.announcers.set(projectRoot, announcer);
    }
    if (!announcer.shouldAnnounce(problems)) return false;
    const withFile = texts.firstProblemWithFile(problems);
    await this.show(texts.graphProblems(problems), {
      'open-problem-file': withFile
        ? () => this.deps.openFile(path.resolve(projectRoot, withFile.path))
        : undefined,
    });
    return true;
  }

  /** XC-06: a rewrite that could not be applied. */
  async rewriteSkipped(reason: string): Promise<void> {
    await this.show(texts.rewriteSkipped(reason));
  }

  /**
   * After a run: the claims of the text that the new values contradict. `Show` opens the first, `Suggest Wording` has
   * a model reword them.
   */
  async claimsBroken(
    projectRoot: string,
    rules: readonly { file: string; line: number; rule: string }[],
    suggest: () => Promise<void>,
  ): Promise<void> {
    const first = rules[0];
    if (!first) return;
    await this.show(texts.claimsBroken(rules), {
      'show-rule': () => this.deps.openFile(path.resolve(projectRoot, first.file), first.line),
      'suggest-wording': suggest,
    });
  }

  /** Check Text: claims that the model calls false and that no rule can state. `Show` opens the first. */
  async claimsDoubted(
    projectRoot: string,
    claims: readonly { file: string; line: number; claim: string }[],
    dismiss: () => Promise<void>,
  ): Promise<void> {
    const first = claims[0];
    if (!first) return;
    await this.show(texts.claimsDoubted(claims), {
      'show-rule': () => this.deps.openFile(path.resolve(projectRoot, first.file), first.line),
      'dismiss-claims': dismiss,
    });
  }

  /** Check text on save found something new. */
  async rulesProposed(
    findings: readonly { file: string; line: number; claim: string }[],
    review: () => Promise<void>,
  ): Promise<void> {
    await this.show(texts.rulesProposed(findings), { 'review-rules': review });
  }

  /** XC-07: a run was exported. */
  async runExported(relativePath: string): Promise<void> {
    await this.show(texts.runExported(relativePath));
  }

  /** XC-07: a run could not be exported. */
  async runNotExported(reason: string): Promise<void> {
    await this.show(texts.runNotExported(reason));
  }

  /** ACT-01, XC-24 (decision L1: not the run summary). */
  async projectInitialized(created: number, skipped: number): Promise<void> {
    await this.show(texts.projectInitialized(created, skipped), {});
  }

  /** XC-08. */
  async acadusExpMissing(): Promise<void> {
    await this.show(texts.acadusExpMissing(), {
      'install-acadus-exp': this.command('acadus.installAcadusExp'),
      'use-built-in-runner': this.command('acadus.useBuiltInRunner'),
      'open-settings': this.openSettings,
    });
  }

  /**
   * MAN-47: the result of a compile. At most one compile notification is open at a time: while the previous
   * one is unanswered the new result is written to the log only, since an editor message cannot be expired.
   */
  async compileResult(
    result: CompilationResult,
    options: { pdfPath: string | null; logPath: string | null },
  ): Promise<void> {
    const notice = texts.compileResult(result, options.pdfPath !== null);
    this.deps.log.info(`${notice.message}${notice.detail ? `: ${notice.detail}` : ''}`);
    if (this.compileNoticeOpen) return;
    this.compileNoticeOpen = true;
    try {
      await this.show(notice, {
        'open-pdf': this.command('acadus.openPdfPreview', options.pdfPath ?? undefined),
        'show-log': options.logPath
          ? () => this.deps.openFile(options.logPath as string)
          : undefined,
      });
    } finally {
      this.compileNoticeOpen = false;
    }
  }

  /** XC-10. */
  async builtInRunnerSelected(): Promise<void> {
    await this.show(texts.builtInRunnerSelected(), { 'open-settings': this.openSettings });
  }

  /** XC-11. */
  async resumedRunEnded(run: ResumedRun): Promise<void> {
    await this.show(texts.resumedRunEnded(run), {
      'propagate-from-outputs': run.producerId
        ? this.command('acadus.propagateFromOutputs', run.producerId)
        : undefined,
    });
  }

  /**
   * XC-14: the generated values file does not exist. `Don't ask for this project` stores the dismissal in the
   * workspace state.
   */
  async missingValuesFile(valuesPath: string, state: StateStore): Promise<void> {
    await this.show(texts.missingValuesFile(valuesPath), {
      'generate-now': this.command('acadus.regenerateAllStale'),
      'dismiss-for-project': () => state.update('acadus.dismissed.missingValuesFile', true),
    });
  }

  /** XC-24: pull or push without a connected Overleaf project. */
  async overleafNotConnected(): Promise<void> {
    await this.show(texts.overleafNotConnected(), {
      'connect-overleaf': this.command('acadus.connectOverleaf'),
    });
  }
}
