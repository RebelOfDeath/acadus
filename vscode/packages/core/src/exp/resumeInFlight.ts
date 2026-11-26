import type { AcadusWorkspace } from '../contracts/workspace';
import type { ExpRunSummary } from '../model/experiments';
import { ExperimentServiceKey } from './ExperimentService';
import { RunMonitorKey } from './RunMonitorService';

/** What was picked up again on activation. */
export interface ResumedWork {
  readonly runs: ExpRunSummary[];
  readonly experiments: string[];
}

/**
 * Follows again the runs and experiments that were in flight when the window last closed (XC-49, RUN-32, IDX-11). The shell
 * calls it after activation when the folder has a manifest, without awaiting the progress tasks it starts, so opening a
 * folder never waits for acadus-exp. Cheap file checks come first: a folder with no `.acadus/jobs/*.json` and no
 * `.acadus/experiments/` starts no process, and nothing is resumed with the built-in runner or without acadus-exp.
 * Kotlin: `AcadusStartupActivity` calling `resumeInFlightAsync` of both services.
 */
export async function resumeInFlightWork(workspace: AcadusWorkspace): Promise<ResumedWork> {
  const [runs, experiments] = await Promise.all([
    workspace.get(RunMonitorKey).resumeInFlight(true),
    workspace.get(ExperimentServiceKey).resumeInFlight(true),
  ]);
  return { runs, experiments };
}
