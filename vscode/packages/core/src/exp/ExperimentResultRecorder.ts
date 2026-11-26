import path from 'node:path';
import type { Operation } from '../contracts/progress';
import { NO_OPERATION } from '../contracts/progress';
import type { AcadusWorkspace } from '../contracts/workspace';
import { serviceKey } from '../contracts/workspace';
import { ExperimentServiceKey } from './ExperimentService';
import { testText } from './ExperimentModels';
import { KnowledgeBaseServiceKey } from '../kb/KnowledgeBaseService';
import { discussResultHint } from '../trajectory/DiscussResult';
import { getString, isObject } from './jsonAccess';

/** A refusal with a message for the person or the agent: bad argument, no experiment, no usable knowledge base. Kotlin: `ExperimentResultException`. */
export class ExperimentResultError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExperimentResultError';
  }
}

/** What an `acadus-kb` command printed, reduced to what recording a result reads. Workstream C6's `KbCliResult` has this shape. */
export interface KbRecordOutcome {
  readonly ok: boolean;
  /** The final JSON object the command printed, when there was one. */
  readonly json: Readonly<Record<string, unknown>> | undefined;
  readonly stdout: string;
  readonly stderr: string;
  failureMessage(): string;
}

/**
 * What the recorder needs from the project's knowledge base. Workstream C6's `KnowledgeBaseService` has these three methods
 * with these shapes (Kotlin: `KnowledgeBaseService.recordResultProblem`, `requirePresent`, `recordResultWithArgs`), and the
 * recorder uses it when nothing is registered under {@link ResultKnowledgeBaseKey} (which a test or another host can do). A
 * refusal of the knowledge base is an error named `KnowledgeBaseError`, whose message is for the person.
 */
export interface ResultKnowledgeBase {
  /**
   * Why a result cannot be recorded for this connection (not a folder; no working acadus-kb; no `ideation` command), or
   * `undefined` when it can.
   */
  recordResultProblem(): Promise<string | undefined>;
  /** The knowledge base folder, rejecting with a `KnowledgeBaseError` when the project has none. */
  requirePresent(): Promise<string>;
  /** Runs `acadus-kb ideation result add <addArgs>` on the knowledge base folder. */
  recordResultWithArgs(addArgs: readonly string[], operation?: Operation): Promise<KbRecordOutcome>;
}
export const ResultKnowledgeBaseKey = serviceKey<ResultKnowledgeBase>(
  'acadus.exp.resultKnowledgeBase',
);

/** The outcome of recording an experiment. Kotlin: `RecordExperimentResultInfo`. */
export interface RecordExperimentResultInfo {
  readonly success: boolean;
  /** `false` when the knowledge base connection (or acadus-kb version) cannot take a result; `message` says why. */
  readonly supported: boolean;
  readonly message: string;
  readonly resultId?: string;
  /** How many runs the result cites. */
  readonly runs: number;
  /** Project-relative path (with `/`) of the bundle that was recorded, when the result carries it. */
  readonly bundlePath?: string;
  /** The run export format acadus-kb accepted. */
  readonly exportFormat?: string;
  /** `false` when an older acadus-kb took the result without the experiment block. */
  readonly experimentIncluded: boolean;
  /** The attempts made, in order: `acadus-run/2 with the experiment bundle`, then the fallbacks. */
  readonly attempts: readonly string[];
  readonly acadusKbResult?: string;
  /** What to do next, when a result was recorded: `acadus_discuss_result` starts a session about it. */
  readonly next?: string;
}

/** acadus-kb's own error for an export it cannot read (`acadus-kb` `ideation/results.py`). */
export const UNKNOWN_FORMAT = 'unknown run export format';
/** argparse's error for an option the installed acadus-kb does not have; the text must also name `--experiment`. */
const EXPERIMENT_REJECTED = /unrecognized arguments/;
export const OUTCOMES: readonly string[] = ['supports', 'contradicts', 'mixed', 'inconclusive'];
const TESTS_PATTERN =
  /^(acadus-kb:kb-[0-9a-hjkmnp-tv-z]{26}\/)?idea-[a-z0-9-]+-[a-z2-7]{6}@[1-9][0-9]*$/;
const VALUE_FLAGS: ReadonlySet<string> = new Set([
  '--tests',
  '--outcome',
  '--statement',
  '--run',
  '--experiment',
  '--user',
  '--kb',
]);

/**
 * The arguments after `acadus-kb ideation result add` in the printed `argv`, every value joined to its flag as
 * `--flag=value` (a statement may start with `-`). `tests` replaces the printed `--tests`, and `statement` the statement,
 * when given. When the printed command had no `--tests` and `tests` is given, `--tests=<tests>` is appended. `null` when
 * `argv` is not a `result add` command. Kotlin: `ExperimentResultRecorder.addArguments`.
 */
export function addArguments(
  argv: readonly string[],
  tests: string,
  statement: string,
): string[] | null {
  const at = argv.indexOf('add');
  if (at < 3 || argv[at - 1] !== 'result' || argv[at - 2] !== 'ideation') return null;
  const out: string[] = [];
  let i = at + 1;
  let sawTests = false;
  while (i < argv.length) {
    const token = argv[i] as string;
    const equals = token.indexOf('=');
    const flag = equals >= 0 ? token.slice(0, equals) : token;
    if (VALUE_FLAGS.has(flag)) {
      let value: string;
      if (equals >= 0) value = token.slice(equals + 1);
      else {
        i += 1;
        const next = argv[i];
        if (next === undefined) return null;
        value = next;
      }
      if (flag === '--tests') {
        sawTests = true;
        out.push(`--tests=${tests !== '' ? tests : value}`);
      } else if (flag === '--statement') {
        out.push(`--statement=${statement !== '' ? statement : value}`);
      } else {
        out.push(`${flag}=${value}`);
      }
    } else {
      out.push(token);
    }
    i += 1;
  }
  if (!sawTests && tests !== '') out.push(`--tests=${tests}`);
  return out;
}

/**
 * Records an experiment as one result in acadus-kb: `acadus-exp experiment export ID --outcome ... --statement ...`, then
 * the `acadus-kb ideation result add` command it prints, run on the project's knowledge base folder with every value as
 * `--flag=value`.
 *
 * Fallback for an older acadus-kb, tried in this order and decided from its error text, not from `--version` (a build
 * carries a version before it has every feature):
 * 1. The first attempt is `acadus-run/2` with `--experiment <bundle>`.
 * 2. When the error says `unrecognized arguments` and names `--experiment` (argparse of a build that has no bundle option),
 *    the export is made again with `--omit-experiment`, and the result has no experiment block.
 * 3. When the error says `unknown run export format` (an acadus-kb that reads only `acadus-run/1`), the export is made again
 *    with `--run-format acadus-run/1 --omit-experiment`.
 *
 * Kotlin: `engine/ExperimentResultRecorder.kt` (IDX-20, IDX-21).
 */
export interface ExperimentResultRecorder {
  /** What the confirmation says: the experiment, the idea version, the number of finished runs, the outcome and the statement. */
  confirmationDetails(
    experimentId: string,
    outcome: string,
    statement: string,
    tests: string,
  ): Promise<string>;
  record(
    experimentId: string,
    outcome: string,
    statement: string,
    tests: string,
    operation?: Operation,
  ): Promise<RecordExperimentResultInfo>;
}
export const ExperimentResultRecorderKey = serviceKey<ExperimentResultRecorder>(
  'acadus.exp.resultRecorder',
);

export class ExperimentResultRecorderImpl implements ExperimentResultRecorder {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get exp() {
    return this.workspace.get(ExperimentServiceKey);
  }

  private get kb(): ResultKnowledgeBase {
    // The project's knowledge base service (workstream C6) has the shape; a test or another host can register its own.
    const kb =
      this.workspace.tryGet(ResultKnowledgeBaseKey) ??
      this.workspace.tryGet(KnowledgeBaseServiceKey);
    if (kb === undefined) {
      throw new ExperimentResultError('The knowledge base is not available in this workspace.');
    }
    return kb;
  }

  async confirmationDetails(
    experimentId: string,
    outcome: string,
    statement: string,
    tests: string,
  ): Promise<string> {
    const status = await this.exp.status(experimentId);
    if (!status.ok) throw new ExperimentResultError(status.error);
    const trimmed = tests.trim();
    const declared = status.value.tests.map(testText).join(', ');
    const versions =
      trimmed !== ''
        ? trimmed
        : declared !== ''
          ? declared
          : 'the idea version the export names (the experiment declares none)';
    return (
      `An AI agent wants to record experiment '${experimentId}' (${status.value.counts.finished} finished runs) as one '${outcome}' result testing ${versions} ` +
      `in the knowledge base: ${statement}\nacadus-kb will file a status proposal for a person to decide; the idea's status is not changed.`
    );
  }

  async record(
    experimentId: string,
    outcome: string,
    statement: string,
    tests: string,
    operation: Operation = NO_OPERATION,
  ): Promise<RecordExperimentResultInfo> {
    const cleanOutcome = outcome.trim().toLowerCase();
    if (!OUTCOMES.includes(cleanOutcome)) {
      throw new ExperimentResultError(
        `Unknown outcome '${outcome}'. Use one of: ${OUTCOMES.join(', ')}.`,
      );
    }
    if (statement.trim() === '') {
      throw new ExperimentResultError(
        "Pass the statement: what the experiment showed, in a person's words.",
      );
    }
    const cleanTests = tests.trim();
    if (cleanTests !== '' && !TESTS_PATTERN.test(cleanTests)) {
      throw new ExperimentResultError(
        "'tests' is <idea id>@<version>, for example idea-trust-calibration-probe-k3x5q2@2, or acadus-kb:<kb id>/<idea id>@<version>.",
      );
    }
    const kb = this.kb;
    const problem = await kb.recordResultProblem();
    if (problem !== undefined) {
      return {
        success: false,
        supported: false,
        message: problem,
        runs: 0,
        experimentIncluded: true,
        attempts: [],
      };
    }
    // Before anything is exported: a project with no knowledge base folder has nowhere to record to.
    try {
      await kb.requirePresent();
    } catch (error) {
      throw asRefusal(error, 'This project has no knowledge base.');
    }

    const cleanStatement = statement.trim();
    const attempts: string[] = [];
    let omit = false;
    let v1 = false;
    let last: RecordExperimentResultInfo | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      attempts.push(
        `${v1 ? 'acadus-run/1' : 'acadus-run/2'} ${omit ? 'without' : 'with'} the experiment bundle`,
      );
      const exported = await this.exp.export(
        experimentId,
        { outcome: cleanOutcome, statement: cleanStatement, omitExperiment: omit, runFormatV1: v1 },
        operation,
      );
      if (!exported.ok) {
        throw new ExperimentResultError(exported.error);
      }
      const printed = exported.value;
      const args = addArguments(printed.argv, cleanTests, cleanStatement);
      if (args === null) {
        throw new ExperimentResultError(
          `acadus-exp printed a command this plugin cannot read: ${printed.argv.join(' ')}`,
        );
      }
      let res: KbRecordOutcome;
      try {
        res = await kb.recordResultWithArgs(args, operation);
      } catch (error) {
        throw asRefusal(error, 'Recording the result failed.');
      }
      const bundle = omit ? null : printed.bundle;
      if (res.ok) {
        const result = res.json?.['result'];
        const id = isObject(result) ? getString(result, 'id') : null;
        const lastLine = lastNonBlank(res.stdout);
        return {
          success: true,
          supported: true,
          message: id !== null ? `Recorded ${id}.` : 'Recorded the result.',
          ...(id !== null ? { resultId: id } : {}),
          runs: printed.runs,
          ...(bundle !== null && bundle !== undefined
            ? { bundlePath: await this.relative(bundle) }
            : {}),
          ...(printed.runFormat !== null ? { exportFormat: printed.runFormat } : {}),
          experimentIncluded: !omit,
          attempts: [...attempts],
          ...(lastLine !== undefined ? { acadusKbResult: lastLine } : {}),
          ...(id !== null ? { next: discussResultHint(id) } : {}),
        };
      }
      const text = `${res.failureMessage()}\n${res.stdout}\n${res.stderr}`;
      last = {
        success: false,
        supported: true,
        message: res.failureMessage(),
        runs: printed.runs,
        ...(printed.runFormat !== null ? { exportFormat: printed.runFormat } : {}),
        experimentIncluded: !omit,
        attempts: [...attempts],
      };
      if (!omit && EXPERIMENT_REJECTED.test(text) && text.includes('--experiment')) {
        omit = true;
      } else if (!v1 && text.includes(UNKNOWN_FORMAT)) {
        v1 = true;
        omit = true;
      } else {
        return last;
      }
    }
    return last as RecordExperimentResultInfo;
  }

  /** The path relative to the project root with `/`; the path as it is when it cannot be made relative. */
  private async relative(file: string): Promise<string> {
    const fs = this.workspace.platform.fs;
    try {
      const root = await fs.realpath(this.workspace.root);
      const target = await fs.realpath(file);
      return path.relative(root, target).split(path.sep).join('/');
    } catch {
      return file;
    }
  }
}

/** A refusal of the knowledge base becomes the recorder's own; any other error is not ours to hide. */
function asRefusal(error: unknown, fallback: string): unknown {
  if (error instanceof Error && error.name === 'KnowledgeBaseError') {
    return new ExperimentResultError(error.message !== '' ? error.message : fallback);
  }
  return error;
}

function lastNonBlank(text: string): string | undefined {
  const lines = text.split(/\r\n|\n|\r/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = (lines[i] ?? '').trim();
    if (line !== '') return line;
  }
  return undefined;
}
