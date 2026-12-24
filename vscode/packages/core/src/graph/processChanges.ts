import type { AcadusWorkspace } from '../contracts/workspace';
import { ProvenanceGraphServiceKey, StalenessDetectorKey } from '../contracts/services';
import type { StaleStatus } from '../model/provenance';
import { MANIFEST } from '../manifest/ArtifactManifestParser';

/** What {@link processChanges} did. */
export interface ChangeOutcome {
  /** The graph was rebuilt (a `.tex` file, the manifest or `.acadus/acadus.conf` changed). `graphRebuilt` was raised. */
  graphRebuilt: boolean;
  /** A `.tex` or `.sty` file changed: the caller tells the PDF sync an input changed (XC-16). */
  pdfInputChanged: boolean;
  /** Staleness was recomputed for the producers the paths affect; `stalenessUpdated` was raised. */
  stalenessRecomputed: boolean;
  /** The statuses recomputed (empty when nothing was affected). */
  statuses: StaleStatus[];
}

/** The project-relative `/` paths that never reach {@link processChanges}: the plugin's own churn. */
export function isIgnoredChange(relative: string): boolean {
  return (
    relative === '.acadus/graph.json' ||
    relative === '.acadus/latex-state.json' ||
    relative === '.acadus/text-check.json' ||
    relative.startsWith('.acadus/runs/') ||
    relative.startsWith('.acadus/exports/') ||
    relative.startsWith('.acadus/agent-jobs/')
  );
}

/**
 * The decision table for a processed set of project-relative paths. Kotlin: `AcadusVfsListener.processChanges`.
 * Debouncing and the "has a manifest" gate are the caller's (the extension's file watcher).
 *
 * - Affected producers are those that list a path as an input or script (exact match or glob match) or
 *   declare it as an artifact path (an output deleted or changed outside a run).
 * - A path ending in `.tex`, or the manifest, or `.acadus/acadus.conf`, rebuilds the graph.
 * - A path ending in `.tex` or `.sty` means the PDF's inputs changed.
 * - If any producer is affected, staleness is recomputed for those producers' artifacts only.
 * - Writes under `.acadus/` other than the manifest and `acadus.conf` (experiment state, plans, jobs,
 *   implementations) rebuild nothing, and `.bib` changes do nothing here.
 */
export async function processChanges(
  workspace: AcadusWorkspace,
  changed: Iterable<string>,
): Promise<ChangeOutcome> {
  const paths = new Set<string>();
  for (const path of changed) if (!isIgnoredChange(path)) paths.add(path);
  const outcome: ChangeOutcome = {
    graphRebuilt: false,
    pdfInputChanged: false,
    stalenessRecomputed: false,
    statuses: [],
  };
  if (paths.size === 0) return outcome;

  const graph = workspace.get(ProvenanceGraphServiceKey);
  // Looked up against the graph as it stands, before a rebuild replaces it, as the plugin does.
  let affected = false;
  for (const path of paths) {
    if (graph.affectedBy(path).size > 0) {
      affected = true;
      break;
    }
  }

  const all = [...paths];
  const manuscriptChange = all.some((p) => p.endsWith('.tex'));
  const manifestChange = all.some((p) => p === MANIFEST || p === '.acadus/acadus.conf');
  if (manuscriptChange || manifestChange) {
    await graph.rebuild();
    outcome.graphRebuilt = true;
  }
  outcome.pdfInputChanged = all.some((p) => p.endsWith('.tex') || p.endsWith('.sty'));
  if (affected) {
    outcome.statuses = await workspace.get(StalenessDetectorKey).recomputeAfterChange(paths);
    outcome.stalenessRecomputed = true;
  }
  return outcome;
}
