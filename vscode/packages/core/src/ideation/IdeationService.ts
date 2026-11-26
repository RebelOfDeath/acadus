import { type Operation, serviceKey } from '../contracts';
import type { RunExportFormat } from './RunExportPort';

/** The outcomes `acadus-kb ideation result add` takes. Kotlin: `IdeationOps.OUTCOMES`. */
export const RESULT_OUTCOMES = ['supports', 'contradicts', 'mixed', 'inconclusive'] as const;
export type ResultOutcome = (typeof RESULT_OUTCOMES)[number];

/**
 * What `acadus-kb ideation result add --tests` accepts: `<idea id>@<version>`, or the long form with the
 * knowledge base's id (`acadus-kb:<kb id>/<idea id>@<version>`). Kotlin: `IdeationOps.TESTS`.
 */
export const RESULT_TESTS_PATTERN =
  /^(acadus-kb:kb-[0-9a-hjkmnp-tv-z]{26}\/)?idea-[a-z0-9-]+-[a-z2-7]{6}@[1-9][0-9]*$/;

/** What an acadus-kb from before `/2` support says about an `acadus-run/2` file. */
export const UNKNOWN_EXPORT_FORMAT_TEXT = 'unknown run export format';

/** The outcome of recording a result. Kotlin: `RecordResultInfo`. */
export interface RecordResultInfo {
  readonly success: boolean;
  /** False when the project's knowledge base connection (or acadus-kb version) cannot take a result; `message` says why. */
  readonly supported: boolean;
  readonly message: string;
  /** Project-relative path (with `/`) of the export that was recorded. */
  readonly exportPath?: string | undefined;
  /** The export format that acadus-kb accepted: `acadus-run/2`, or `acadus-run/1` for an acadus-kb that does not read `/2` yet. */
  readonly exportFormat?: string | undefined;
  /** The recorded result's id, from acadus-kb. */
  readonly resultId?: string | undefined;
  /** acadus-kb's own JSON answer on one line: the result and the status proposal it filed. */
  readonly acadusKbResult?: string | undefined;
  /** What to do next, when a result was recorded: `acadus_discuss_result` starts a session about it. */
  readonly next?: string | undefined;
}

export interface RecordRunResultRequest {
  readonly runId: string;
  /** `supports`, `contradicts`, `mixed`, or `inconclusive`, in any case. */
  readonly outcome: string;
  /** What the run showed, in a person's words. */
  readonly statement: string;
  /** `<idea id>@<version>` or the long form; empty or absent when the run's record names exactly one. */
  readonly tests?: string;
  /** Export in exactly this format and do not retry. Default: `acadus-run/2`, then `acadus-run/1` when acadus-kb does not know `/2`. */
  readonly format?: RunExportFormat;
}

/**
 * Exporting a run for acadus-kb and recording what it showed as a result on an idea version: the service
 * behind the `acadus_record_result` tool. Kotlin: `IdeationOps` (`recordResult`, `confirmationDetails`).
 * Checks of the arguments fail with a `ToolError`; a knowledge base that cannot take a result is a
 * `RecordResultInfo` with `supported: false`, and nothing is written.
 */
export interface IdeationService {
  /**
   * Checks the arguments, exports the run again so the file is current, and runs `acadus-kb ideation result
   * add`. The export is `acadus-run/2` unless `format` says otherwise; when `format` is not given and
   * acadus-kb answers that it does not know the format (an acadus-kb from before `/2` support), the run is
   * exported again as `acadus-run/1` and the command repeated. Trying, not reading `--version`, because a
   * build carries a version number before it has every format of that release.
   */
  recordRunResult(
    request: RecordRunResultRequest,
    operation?: Operation,
  ): Promise<RecordResultInfo>;
  /**
   * What the confirmation prompt says: the run, the idea version(s) the result will test (the `tests`
   * argument, else the record's declaration), and that a status proposal follows. Rejects for an unknown
   * run before anything is asked.
   */
  confirmationDetails(
    runId: string,
    outcome: string,
    statement: string,
    tests: string,
  ): Promise<string>;
}

export const IdeationServiceKey = serviceKey<IdeationService>('acadus.ideation');
