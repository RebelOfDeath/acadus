import type { CitationReport, UnresolvedCitation } from '../model/problems';

/** The shape of the versioned JSON report, as the agent layer checks it. `reason` and `warnings` may be missing. */
export const ARS_REPORT_SCHEMA =
  '{"type":"object","required":["checked","unresolved"],"properties":{' +
  '"version":{"type":"integer"},"checked":{"type":"integer"},' +
  '"unresolved":{"type":"array","items":{"type":"object","required":["key"],"properties":{"key":{"type":"string"},"reason":{"type":"string"}}}},' +
  '"warnings":{"type":"array","items":{"type":"string"}}}}';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parse the versioned JSON report (`{version, checked, unresolved: [{key, reason}], warnings}`). Takes the
 * text from the first `{` to the last `}`, which tolerates a Markdown code fence or prose around the object
 * that a model reply often has. `undefined` when there are no braces or the object does not decode: a field
 * of the wrong type is an error (`checked` as text), a missing one takes its default (`checked` 0, `reason`
 * "not found", no warnings), unknown fields are ignored. Kotlin: `ArsAdapter.tryParseJson`.
 */
export function parseArsJsonReport(output: string): CitationReport | undefined {
  const start = output.indexOf('{');
  const end = output.lastIndexOf('}');
  if (start < 0 || end <= start) return undefined;
  const extracted = output.slice(start, end + 1);
  let json: unknown;
  try {
    json = JSON.parse(extracted);
  } catch {
    return undefined;
  }
  if (!isRecord(json)) return undefined;

  const version = json.version;
  if (version !== undefined && !isInteger(version)) return undefined;
  const checked = json.checked === undefined ? 0 : json.checked;
  if (!isInteger(checked)) return undefined;

  const unresolved: UnresolvedCitation[] = [];
  if (json.unresolved !== undefined) {
    if (!Array.isArray(json.unresolved)) return undefined;
    for (const item of json.unresolved as unknown[]) {
      if (!isRecord(item) || typeof item.key !== 'string') return undefined;
      const reason = item.reason === undefined ? 'not found' : item.reason;
      if (typeof reason !== 'string') return undefined;
      unresolved.push({ key: item.key, reason });
    }
  }

  const warnings: string[] = [];
  if (json.warnings !== undefined) {
    if (!Array.isArray(json.warnings)) return undefined;
    for (const warning of json.warnings as unknown[]) {
      if (typeof warning !== 'string') return undefined;
      warnings.push(warning);
    }
  }

  return {
    checked,
    unresolved: unresolved.map((u) => u.key),
    unresolvedDetails: unresolved,
    warnings,
    raw: extracted,
  };
}

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

/**
 * The line-based fallback for a script that prints no JSON: every non-blank line of standard output counts
 * as checked, lines with `UNRESOLVED` or `NOT FOUND` (any case) are the unresolved ones, trimmed.
 * Kotlin: `parseCitationOutputLegacy`.
 */
export function parseArsLegacyOutput(stdout: string, stderr: string): CitationReport {
  const lines = stdout.split(/\r\n|\n|\r/).filter((line) => line.trim() !== '');
  const unresolved = lines
    .filter((line) => /UNRESOLVED/i.test(line) || /NOT FOUND/i.test(line))
    .map((line) => line.trim());
  return {
    checked: lines.length,
    unresolved,
    unresolvedDetails: [],
    warnings: [],
    raw: stderr.trim() !== '' ? `${stdout}\n---\n${stderr}` : stdout,
  };
}

/**
 * The dialog text for a citation report. A failed run and a run that checked nothing are reported as such,
 * not as "All 0 citations resolved successfully". Kotlin: `CheckCitationsAction.summarize`.
 */
export function summarizeCitationReport(report: CitationReport): string {
  if (report.failure !== undefined && report.failure !== null) {
    return `The citation check did not complete.\n\n${report.failure}`;
  }
  const warnings =
    report.warnings.length > 0
      ? `\n\nWarnings:\n${report.warnings.map((w) => `  ! ${w}`).join('\n')}`
      : '';
  if (report.checked === 0 && report.unresolved.length === 0) {
    return (
      'ARS finished without checking any citations. Check that the manuscript cites entries ' +
      `from its bibliography.${warnings}`
    );
  }
  if (report.unresolved.length === 0) {
    return `All ${report.checked} citations resolved successfully.${warnings}`;
  }
  const lines =
    report.unresolvedDetails.length > 0
      ? report.unresolvedDetails.map((u) => `  - ${u.key}: ${u.reason}`).join('\n')
      : report.unresolved.map((u) => `  - ${u}`).join('\n');
  return `Checked ${report.checked} citations.\nUnresolved (${report.unresolved.length}):\n${lines}${warnings}`;
}

/** Whether the dialog for `report` is a warning (a failure or nothing checked) rather than information. */
export function isCitationReportWarning(report: CitationReport): boolean {
  return (report.failure !== undefined && report.failure !== null) || report.checked === 0;
}
