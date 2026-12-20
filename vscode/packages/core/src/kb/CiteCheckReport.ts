import { type JsonObject, asArray, asObject, contentOrNull, objectsOf } from './jsonAccess';

/** One field that differs between a `.bib` entry and the record acadus-kb found, as readable text. */
export interface CiteDifference {
  readonly field: string;
  readonly bib: string;
  readonly found: string;
}

/** What `acadus-kb cite-check` said about one entry. Kotlin: `CiteEntry`. */
export interface CiteEntry {
  readonly key: string;
  /** `verified`, `mismatch`, `not_found` or `skipped`. */
  readonly status: string;
  readonly reason: string;
  readonly differences: readonly CiteDifference[];
  /** The title of the record that matched. */
  readonly foundTitle: string | undefined;
  /** For a `not_found` entry, the closest record, with its year: `Title (2020)`. */
  readonly closestTitle: string | undefined;
  /** Whether a knowledge base was checked and holds the paper; `undefined` when none was checked. */
  readonly inKb: boolean | undefined;
  readonly paperId: string | undefined;
}

/** The report `acadus-kb cite-check --json` prints, with the original JSON kept in `raw` for the MCP tool. Kotlin: `CiteCheckReport`. */
export interface CiteCheckReport {
  readonly status: string;
  readonly total: number;
  readonly verified: number;
  readonly mismatch: number;
  readonly notFound: number;
  readonly skipped: number;
  readonly inKb: number | undefined;
  readonly offline: boolean;
  readonly lookupErrors: number;
  readonly entries: readonly CiteEntry[];
  readonly raw: JsonObject;
}

export const CITE_MISMATCH = 'mismatch';
export const CITE_NOT_FOUND = 'not_found';

export function isCiteProblem(entry: CiteEntry): boolean {
  return entry.status === CITE_MISMATCH || entry.status === CITE_NOT_FOUND;
}

/** The entries that are a mismatch or not_found. */
export function citeProblems(report: CiteCheckReport): CiteEntry[] {
  return report.entries.filter(isCiteProblem);
}

/** Whether no entry is a mismatch or not_found. */
export function citeClean(report: CiteCheckReport): boolean {
  return report.mismatch === 0 && report.notFound === 0;
}

/** One line for a list: the key, then the fields that differ or the reason. */
export function describeCiteEntry(entry: CiteEntry): string {
  if (entry.status === CITE_MISMATCH && entry.differences.length > 0) {
    return `${entry.key}: ${entry.differences
      .map(
        (d) =>
          `${d.field} is ${d.bib === '' ? 'empty' : d.bib} in the bibliography, ${d.found === '' ? 'none' : d.found} in the record`,
      )
      .join('; ')}`;
  }
  if (entry.status === CITE_NOT_FOUND) {
    return `${entry.key}: ${entry.reason}${entry.closestTitle !== undefined ? ` Closest match: ${entry.closestTitle}.` : ''}`;
  }
  return `${entry.key}: ${entry.reason}`;
}

/** The one-line result shown in the notification. */
export function summarizeCiteReport(report: CiteCheckReport): string {
  const clean = citeClean(report);
  let text = clean
    ? `All ${report.total} entries checked: ${report.verified} verified`
    : `${report.total} entries checked: ${report.verified} verified, ${report.mismatch} with differences, ${report.notFound} not found`;
  if (report.skipped > 0) text += `, ${report.skipped} skipped`;
  if (clean) text += ', no problems';
  text += '.';
  if (report.inKb !== undefined) text += ` ${report.inKb} in the knowledge base.`;
  if (report.offline) text += ' Offline: knowledge base and cache only.';
  else if (report.lookupErrors > 0) {
    text += ` ${report.lookupErrors} lookups failed; those entries show as not found.`;
  }
  return text;
}

/** Reads the report; `undefined` when the JSON is not one (acadus-kb printed no report). */
export function parseCiteReport(json: JsonObject | undefined): CiteCheckReport | undefined {
  if (json === undefined) return undefined;
  const summary = asObject(json['summary']);
  if (summary === undefined || !Array.isArray(json['entries'])) return undefined;
  const count = (key: string): number => {
    const value = summary[key];
    return typeof value === 'number' ? Math.trunc(value) : 0;
  };
  const inKb = summary['in_kb'];
  return {
    status: contentOrNull(json['status']) ?? 'success',
    total: count('total'),
    verified: count('verified'),
    mismatch: count('mismatch'),
    notFound: count('not_found'),
    skipped: count('skipped'),
    inKb: typeof inKb === 'number' ? Math.trunc(inKb) : undefined,
    offline: json['offline'] === true,
    lookupErrors: count('lookup_errors'),
    entries: objectsOf(json['entries']).map(parseEntry),
    raw: json,
  };
}

function parseEntry(o: JsonObject): CiteEntry {
  const kb = asObject(o['kb']);
  const closest = asObject(o['closest']);
  const closestTitle = text(closest?.['title']);
  const closestYear = text(closest?.['year']);
  return {
    key: text(o['key']) ?? '',
    status: text(o['status']) ?? '',
    reason: text(o['reason']) ?? '',
    differences: objectsOf(o['differences']).map((d) => ({
      field: text(d['field']) ?? '',
      bib: text(d['bib']) ?? '',
      found: text(d['found']) ?? '',
    })),
    foundTitle: text(asObject(o['found'])?.['title']),
    closestTitle:
      closestTitle === undefined
        ? undefined
        : closestTitle + (closestYear !== undefined ? ` (${closestYear})` : ''),
    inKb: kb === undefined ? undefined : kb['in_kb'] === true,
    paperId: text(kb?.['paper_id']),
  };
}

/** A string as it is, a list joined with commas, a number as written; empty text and `null` are `undefined`. */
function text(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    const parts = asArray(value)
      .map(text)
      .filter((p): p is string => p !== undefined);
    return parts.length === 0 ? undefined : parts.join(', ');
  }
  const content = contentOrNull(value);
  return content === undefined || content === '' ? undefined : content;
}

/** The 1-based line of the `@type{key,` that starts the entry `key` in `bibText`, or `undefined`. */
export function citeEntryLine(bibText: string, key: string): number | undefined {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`@\\s*[A-Za-z]+\\s*[{(]\\s*${escaped}\\s*,`).exec(bibText);
  if (match === null) return undefined;
  let line = 1;
  for (let i = 0; i < match.index; i++) if (bibText.charCodeAt(i) === 10) line++;
  return line;
}
