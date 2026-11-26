import type { TempProject } from '@acadus/core/testing';

/** What a suite opens: the argument that goes to VS Code, and the temporary projects to remove afterwards. */
export interface Opened {
  readonly target: string;
  readonly projects: readonly TempProject[];
  /** A scratch folder to remove afterwards. */
  readonly scratch?: string;
}

/**
 * One integration suite: the window it needs and the mocha file that runs in it. Each suite is one file in
 * `test/suites/` that exports its definition as `suite`; `runTest.ts` collects those files, so adding a suite
 * edits no shared list.
 */
export interface SuiteDefinition {
  /** The suite's name, as `ACADUS_SUITES` selects it. */
  readonly name: string;
  /** The compiled mocha file in `test/suite/`, without `.js`, for example `active.test`. */
  readonly testFile: string;
  /** Returns `undefined` when the suite cannot run on this machine (it is skipped with a note). */
  open(): Promise<Opened | undefined>;
  /** Written to the user settings of the test window (settings that a folder cannot hold). */
  readonly userSettings?: Record<string, unknown>;
  /** Environment variables of the test window. */
  readonly env?: Record<string, string>;
  /** Run the views harness (test/views-harness) instead of the extension. See scripts/prepare-views-harness.mjs. */
  readonly harness?: boolean;
}

export function defineSuite(definition: SuiteDefinition): SuiteDefinition {
  return definition;
}
