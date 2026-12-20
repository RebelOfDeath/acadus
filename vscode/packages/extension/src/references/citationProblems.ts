import {
  type CiteCheckReport,
  type CiteEntry,
  CITE_NOT_FOUND,
  citeClean,
  citeEntryLine,
  citeProblems,
  describeCiteEntry,
  summarizeCiteReport,
} from '@acadus/core';

/** A mismatch or not_found entry with the line of the `.bib` file it starts on (0-based; line 0 when the entry is not found in the text). */
export interface LocatedCitationProblem {
  readonly entry: CiteEntry;
  readonly line: number;
  /** The text of the list and of the diagnostic. */
  readonly message: string;
}

/** The problems of a report, in file order, each with its line in `bibText`. */
export function locateCitationProblems(
  report: CiteCheckReport,
  bibText: string,
): LocatedCitationProblem[] {
  return citeProblems(report)
    .map((entry) => ({
      entry,
      line: (citeEntryLine(bibText, entry.key) ?? 1) - 1,
      message: describeCiteEntry(entry),
    }))
    .sort((a, b) => a.line - b.line);
}

/** The notification of a finished check: the summary, as a warning when an entry has a problem. */
export function citationMessage(
  report: CiteCheckReport,
  fileName: string,
): { level: 'info' | 'warning'; text: string } {
  return {
    level: citeClean(report) ? 'info' : 'warning',
    text: `${summarizeCiteReport(report)} (${fileName})`,
  };
}

/** The `[ ]` icon prefix of a list row: a not_found entry reads as a missing paper, a mismatch as a difference. */
export function citationLabel(problem: LocatedCitationProblem): string {
  return `${problem.entry.status === CITE_NOT_FOUND ? 'Not found' : 'Differs'}: ${problem.entry.key}`;
}
