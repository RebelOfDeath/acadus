import { ProvenanceGraphServiceKey, StalenessDetectorKey } from '../contracts/services';
import type { AcadusWorkspace } from '../contracts/workspace';

/**
 * `rebuildGraph` of `support.ts` for a workspace that may not have the graph services registered (the
 * ops of Overleaf, project setup and references work without them in tests): rebuild and recompute
 * staleness when the services exist, do nothing when they do not.
 */
export async function rebuildGraphIfRegistered(workspace: AcadusWorkspace): Promise<void> {
  const graph = workspace.tryGet(ProvenanceGraphServiceKey);
  if (graph) await graph.rebuild();
  const staleness = workspace.tryGet(StalenessDetectorKey);
  if (staleness) await staleness.recomputeAll();
}
