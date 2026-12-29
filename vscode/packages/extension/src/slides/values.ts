import {
  type AcadusWorkspace,
  producerRunSummary,
  ProvenanceGraphServiceKey,
  readValues,
  StalenessDetectorKey,
} from '@acadus/core';
import type { ValueInfo } from '@acadus/webview-ui/slides/protocol';

/** What a compile shows for a value that no run has written. */
const UNKNOWN = '??';

/** The generated values for a deck that is compiled in `rootDir`, with their freshness as last computed, sorted by id. */
export async function deckValues(
  workspace: AcadusWorkspace,
  rootDir: string,
): Promise<ValueInfo[]> {
  const { values: written } = await readValues(workspace, rootDir);
  const declared = new Map<string, string>();
  for (const producer of workspace.tryGet(ProvenanceGraphServiceKey)?.graph().producers ?? [])
    for (const artifact of producer.artifacts)
      if (artifact.kind === 'value')
        declared.set(artifact.id, `Written by ${producerRunSummary(producer)}`);
  const stale = new Set(
    (workspace.tryGet(StalenessDetectorKey)?.lastKnownStale() ?? []).map((s) => s.artifactId),
  );
  return [...new Set([...written.keys(), ...declared.keys()])].sort().map((id) => {
    const description = declared.get(id);
    return {
      id,
      value: written.get(id) ?? UNKNOWN,
      stale: declared.has(id) && stale.has(id),
      ...(description === undefined ? {} : { description }),
    };
  });
}
