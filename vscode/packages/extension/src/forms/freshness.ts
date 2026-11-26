import type { FreshnessReport } from '@acadus/core';
import type { ExplainFreshnessData } from '@acadus/webview-ui/src/forms/types';

/**
 * The view of Explain Freshness (PRV-33) for the report that C2's `explainFreshness` builds: the plugin's
 * preformatted block as the text, and the input table. The text is the report's `summary`, which includes the
 * note for a fingerprint recorded in another environment (decision L2).
 */
export function freshnessView(report: FreshnessReport): ExplainFreshnessData {
  return {
    producerId: report.producerId,
    text: report.summary,
    inputs: report.inputs.map((row) => ({ path: row.path, hash: row.hashPrefix })),
    ...(report.offerRegenerate ? { offerRegenerate: true } : {}),
  };
}
