import path from 'node:path';
import { type AcadusWorkspace, ToolError, resolveSettings } from '../contracts';
import { ImplementationServiceKey, allRecords } from '../implementation';
import type { ImplementationRecord } from '../model/implementation';

/** How long after the configured time limit a `running` record still counts as a live job. */
const GRACE_MS = 10 * 60 * 1000;

/**
 * The implementation of this project that has an implement agent working on it now, or `undefined`.
 *
 * An implement job leaves a record in state `running` in its worktree from `prepare` until the flow writes the
 * final record. The agent layer writes the job's own record (`.acadus/agent-jobs/<job id>.json`) when the job
 * ends, so a `running` record whose job record exists is not live. A record that is older than the time limit
 * of implement jobs plus ten minutes comes from a job that died with its window, and does not count either.
 * New in the port (no Kotlin counterpart): see the PORT_NOTES entry on the implement guard.
 */
export async function findRunningImplementation(
  workspace: AcadusWorkspace,
): Promise<ImplementationRecord | undefined> {
  const { fs, clock, settings } = workspace.platform;
  const root = await workspace.get(ImplementationServiceKey).worktreeRoot();
  let entries;
  try {
    entries = await fs.readDir(root);
  } catch {
    return undefined;
  }
  const limits = resolveSettings((key) => settings.get(key));
  const oldest = clock.now() - limits.implementationTimeoutMinutes * 60_000 - GRACE_MS;
  for (const entry of entries) {
    if (entry.type !== 'directory') continue;
    for (const record of await allRecords(fs, path.join(root, entry.name))) {
      if (record.state !== 'running') continue;
      const created = Date.parse(record.created_at);
      if (Number.isFinite(created) && created < oldest) continue;
      const finishedJob = path.join(
        workspace.root,
        '.acadus',
        'agent-jobs',
        `${record.agent.job_id}.json`,
      );
      if ((await fs.stat(finishedJob)) !== undefined) continue;
      return record;
    }
  }
  return undefined;
}

/** Refuses `acadus_implement_plan` while an implement agent is running for this project. */
export async function refuseWhileImplementing(workspace: AcadusWorkspace): Promise<void> {
  const running = await findRunningImplementation(workspace);
  if (running !== undefined) {
    throw new ToolError(
      `An implement agent is already running for this project (plan ${running.plan}, record ${running.id}). ` +
        'acadus_implement_plan is refused while an implementation is running, so an implement agent cannot start another one. ' +
        'Wait for the running one to finish or cancel it, then call this tool again.',
    );
  }
}
