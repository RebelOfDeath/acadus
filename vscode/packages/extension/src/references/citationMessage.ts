import { type CitationReport, summarizeCitationReport } from '@acadus/core';

/** The licence notice of the ARS skills, shown when citation checking is not configured. */
export const ARS_LICENSE_NOTICE =
  'ARS (academic-research-skills) is bundled out of the box via the Claude Code CLI. Its CC-BY-NC-4.0 license permits internal, noncommercial use only.';

/**
 * The message of the citation check (parity items ACT-09, REF-33): the report's summary, as a warning when
 * the check did not run to completion or checked nothing, else as information.
 */
export function citationMessage(report: CitationReport): {
  level: 'info' | 'warning';
  text: string;
} {
  const failed = (report.failure !== undefined && report.failure !== null) || report.checked === 0;
  return { level: failed ? 'warning' : 'info', text: summarizeCitationReport(report) };
}
