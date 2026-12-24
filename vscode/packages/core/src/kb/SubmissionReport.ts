import { type JsonObject, asObject, contentOrNull, objectsOf } from './jsonAccess';

/** A venue `acadus-kb submit-check` has rules for. */
export interface SubmissionVenue {
  readonly id: string;
  readonly name: string;
  readonly year: number;
  readonly read: string;
  readonly old: boolean;
}

/** The venues, and the one whose style the manuscript loads, if any. */
export interface SubmissionVenues {
  readonly venues: readonly SubmissionVenue[];
  readonly guess: string | undefined;
}

/** `wrong` is measured exactly, `looks_wrong` is for a person to judge, `could_not_verify` was not tested. */
export const SUBMISSION_LABELS = ['wrong', 'looks_wrong', 'could_not_verify'] as const;
export type SubmissionLabel = (typeof SUBMISSION_LABELS)[number];

const CHECKS = ['pages', 'format', 'anonymity', 'sections', 'references', 'leftovers', 'results'];

/** One finding. `file` is relative to the report's project folder; `line` and `page` are 1-based. */
export interface SubmissionFinding {
  readonly check: string;
  readonly code: string;
  readonly label: string;
  readonly message: string;
  readonly rule: { readonly text: string; readonly url: string };
  readonly file: string | null;
  readonly line: number | null;
  readonly page: number | null;
  readonly evidence: string | null;
}

/** The report `acadus-kb submit-check --json` prints, to which the editors add the `results` findings. */
export interface SubmissionReport {
  readonly venueName: string;
  readonly read: string;
  readonly guide: string;
  /** The folder the findings' files are relative to. */
  readonly project: string;
  readonly tex: string;
  /** The `.tex` files of the manuscript, relative to `project`. */
  readonly files: readonly string[];
  readonly pdfPath: string | undefined;
  readonly warnings: readonly string[];
  readonly findings: readonly SubmissionFinding[];
  readonly notes: readonly string[];
  readonly notChecked: readonly string[];
  readonly raw: JsonObject;
}

/** "NeurIPS 2026", from "NeurIPS 2026, main track submission". */
export function submissionShortName(report: SubmissionReport): string {
  return report.venueName.split(',')[0] ?? report.venueName;
}

export function submissionCounts(report: SubmissionReport): Record<SubmissionLabel, number> {
  const count = (label: string): number => report.findings.filter((f) => f.label === label).length;
  return {
    wrong: count('wrong'),
    looks_wrong: count('looks_wrong'),
    could_not_verify: count('could_not_verify'),
  };
}

export function summarizeSubmission(report: SubmissionReport): string {
  const n = report.findings.length;
  const name = submissionShortName(report);
  if (n === 0) return `No findings for ${name}.`;
  const counts = submissionCounts(report);
  return `${n} finding${n === 1 ? '' : 's'} for ${name}: ${counts.wrong} wrong, ${counts.looks_wrong} looks wrong, ${counts.could_not_verify} could not be verified.`;
}

/** `file:line`, the file, `page N`, or nothing. */
export function submissionPlace(finding: SubmissionFinding): string {
  if (finding.file !== null) {
    return finding.file + (finding.line === null ? '' : `:${finding.line}`);
  }
  return finding.page === null ? '' : `page ${finding.page}`;
}

/** The report with more findings, in the order acadus-kb uses (label first, then check and place). */
export function extendSubmission(
  report: SubmissionReport,
  findings: readonly SubmissionFinding[],
  notes: readonly string[] = [],
  notChecked: readonly string[] = [],
): SubmissionReport {
  const text = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  return {
    ...report,
    findings: [...report.findings, ...findings].sort(
      (a, b) =>
        (SUBMISSION_LABELS as readonly string[]).indexOf(a.label) -
          (SUBMISSION_LABELS as readonly string[]).indexOf(b.label) ||
        CHECKS.indexOf(a.check) - CHECKS.indexOf(b.check) ||
        text(a.file ?? '', b.file ?? '') ||
        (a.line ?? 0) - (b.line ?? 0) ||
        (a.page ?? 0) - (b.page ?? 0),
    ),
    notes: [...report.notes, ...notes],
    notChecked: [...report.notChecked, ...notChecked],
  };
}

/** The report in the shape acadus-kb prints it, for the agent tool. */
export function submissionJson(report: SubmissionReport): JsonObject {
  return {
    status: report.findings.length === 0 ? 'success' : 'issues',
    venue: report.raw['venue'] ?? null,
    project: report.project,
    tex: report.tex,
    files: [...report.files],
    pdf: report.raw['pdf'] ?? null,
    warnings: [...report.warnings],
    findings: report.findings.map((f) => ({ ...f, rule: { ...f.rule } })),
    notes: [...report.notes],
    not_checked: [...report.notChecked],
    summary: submissionCounts(report),
  };
}

const text = (value: unknown): string => contentOrNull(value) ?? '';
const optional = (value: unknown): string | null => contentOrNull(value) || null;
const integer = (value: unknown): number | null =>
  typeof value === 'number' ? Math.trunc(value) : null;
const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(text).filter((t) => t !== '') : [];

/** Reads the report; `undefined` when the JSON is not one (acadus-kb printed no report). */
export function parseSubmissionReport(json: JsonObject | undefined): SubmissionReport | undefined {
  const venue = asObject(json?.['venue']);
  if (json === undefined || venue === undefined || !Array.isArray(json['findings'])) {
    return undefined;
  }
  return {
    venueName: text(venue['name']),
    read: text(venue['read']),
    guide: text(venue['guide']),
    project: text(json['project']),
    tex: text(json['tex']),
    files: texts(json['files']),
    pdfPath: optional(asObject(json['pdf'])?.['path']) ?? undefined,
    warnings: texts(json['warnings']),
    findings: objectsOf(json['findings']).map((f) => {
      const rule = asObject(f['rule']);
      return {
        check: text(f['check']),
        code: text(f['code']),
        label: text(f['label']),
        message: text(f['message']),
        rule: { text: text(rule?.['text']), url: text(rule?.['url']) },
        file: optional(f['file']),
        line: integer(f['line']),
        page: integer(f['page']),
        evidence: optional(f['evidence']),
      };
    }),
    notes: texts(json['notes']),
    notChecked: texts(json['not_checked']),
    raw: json,
  };
}

/** Reads `submit-check --venues --json`; `undefined` when the JSON is not that. */
export function parseSubmissionVenues(json: JsonObject | undefined): SubmissionVenues | undefined {
  if (json === undefined || !Array.isArray(json['venues'])) return undefined;
  return {
    venues: objectsOf(json['venues'])
      .map((v) => ({
        id: text(v['id']),
        name: text(v['name']),
        year: integer(v['year']) ?? 0,
        read: text(v['read']),
        old: v['old'] === true,
      }))
      .filter((v) => v.id !== ''),
    guess: optional(json['guess']) ?? undefined,
  };
}
