import {
  type AcadusWorkspace,
  type Disposable,
  LaTeXPdfSyncServiceKey,
  processChanges,
  ProvenanceGraphServiceKey,
  StalenessDetectorKey,
} from '@acadus/core';

/**
 * Hands the batches of `filesChanged` to core's `processChanges` (parity item XC-71): the graph is rebuilt
 * for `.tex` files, the manifest and `acadus.conf`, staleness is recomputed for the producers a path
 * affects, and the PDF sync hears that a `.tex` or `.sty` input changed (`onInputChanged`, which notifies,
 * compiles or does nothing by the PDF sync mode). Batches are processed one after another, so a burst of
 * saves cannot run two rebuilds at once. A failure is logged and the next batch still runs.
 *
 * `onValuesWritten` needs no call from here: the propagation service raises it itself after it writes the
 * values file.
 */
export function startChangeProcessing(workspace: AcadusWorkspace): Disposable {
  if (!workspace.has(ProvenanceGraphServiceKey) || !workspace.has(StalenessDetectorKey)) {
    return { dispose() {} };
  }
  let chain: Promise<void> = Promise.resolve();
  return workspace.platform.events.on('filesChanged', ({ paths }) => {
    chain = chain.then(async () => {
      if (workspace.isDisposed) return;
      try {
        const outcome = await processChanges(workspace, paths);
        if (outcome.pdfInputChanged) {
          await workspace.tryGet(LaTeXPdfSyncServiceKey)?.onInputChanged();
        }
      } catch (error) {
        workspace.platform.log.warn(
          `Processing file changes failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    });
  });
}
