import { readFile } from 'node:fs/promises';
import type { Operation } from '../../../src/contracts';
import type { KbRecordOutcome, ResultKnowledgeBase } from '../../../src/exp';

export interface FakeResultKbOptions {
  /** Whether `result add` knows `--experiment` (default true); otherwise "unrecognized arguments". */
  experimentBundle?: boolean;
  /** Whether `result add` reads `acadus-run/2` exports (default true); otherwise "unknown run export format". */
  runExport2?: boolean;
  /** Why results cannot be recorded (a connection that is not a folder, no `ideation` command). */
  problem?: string;
  /** The project has a knowledge base folder (default true). */
  present?: boolean;
}

class Outcome implements KbRecordOutcome {
  constructor(
    readonly ok: boolean,
    readonly json: Record<string, unknown> | undefined,
    readonly stdout: string,
    readonly stderr: string,
    private readonly message: string,
  ) {}
  failureMessage(): string {
    return this.message;
  }
}

/**
 * The part of the scripted acadus-kb of the plugin's tests that `ideation result add` plays, as a {@link ResultKnowledgeBase}:
 * it reads the `--run` export files that the fake acadus-exp wrote, answers with a result id, and fails the way an older
 * acadus-kb does. Port of the behaviour of `FakeAcadusKb` (the CLI itself is workstream C6's).
 */
export class FakeResultKb implements ResultKnowledgeBase {
  /** The arguments of every `result add`, oldest first. */
  readonly calls: string[][] = [];
  /** The `format` of each run export `result add` read, oldest first. */
  readonly formats: string[] = [];
  /** How many `--run` exports each accepted or refused `result add` was given. */
  readonly runCounts: number[] = [];
  lastStatement: string | undefined;
  requirePresentCalls = 0;

  constructor(private readonly options: FakeResultKbOptions = {}) {}

  recordResultProblem(): Promise<string | undefined> {
    return Promise.resolve(this.options.problem);
  }

  requirePresent(): Promise<string> {
    this.requirePresentCalls++;
    if (this.options.present === false) {
      const error = new Error(
        'This project has no knowledge base at literature/. Set one up first.',
      );
      error.name = 'KnowledgeBaseError';
      return Promise.reject(error);
    }
    return Promise.resolve('/kb');
  }

  async recordResultWithArgs(
    addArgs: readonly string[],
    _operation?: Operation,
  ): Promise<KbRecordOutcome> {
    this.calls.push([...addArgs]);
    const opt = (name: string): string => {
      const found = addArgs.find((a) => a.startsWith(`${name}=`));
      return found === undefined ? '' : found.slice(name.length + 1);
    };
    const bundleArgs = addArgs.filter((a) => a.startsWith('--experiment'));
    if (bundleArgs.length > 0 && this.options.experimentBundle === false) {
      const stderr = `usage: acadus-kb ideation result add [-h]\nacadus-kb ideation result add: error: unrecognized arguments: ${bundleArgs.join(' ')}\n`;
      return new Outcome(
        false,
        undefined,
        '',
        stderr,
        'acadus-kb ideation result add: error: unrecognized arguments',
      );
    }
    this.runCounts.push(addArgs.filter((a) => a.startsWith('--run')).length);
    const exported = JSON.parse(await readFile(opt('--run'), 'utf8')) as {
      format?: string;
      tests?: { idea: string; version: number }[];
    };
    this.formats.push(exported.format ?? '');
    const failure = (json: Record<string, unknown>, message: string): Outcome =>
      new Outcome(false, json, `${JSON.stringify(json)}\n`, '', message);
    if (exported.format === 'acadus-run/2' && this.options.runExport2 === false) {
      const error = "unknown run export format 'acadus-run/2'; this acadus-kb reads 'acadus-run/1'";
      return failure({ status: 'failure', error }, error);
    }
    if (opt('--statement').includes('FAIL')) {
      const reason = 'result add: the run did not pass';
      return failure({ status: 'failure', reason }, reason);
    }
    this.lastStatement = opt('--statement');
    const tests =
      opt('--tests') || `${exported.tests?.[0]?.idea ?? ''}@${exported.tests?.[0]?.version ?? ''}`;
    const json = {
      status: 'success',
      result: {
        id: 'result-fake-nk2cvj',
        outcome: opt('--outcome'),
        tests_ref: tests,
        runs: this.runCounts.at(-1),
      },
      status_proposal: { filed: true, proposal: 'prop-1', previous: 'draft', status: 'tested' },
    };
    return new Outcome(true, json, `${JSON.stringify(json)}\n`, '', '');
  }
}
