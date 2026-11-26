/**
 * Why the bibliography step (biber or bibtex) of a latexmk run failed.
 *
 * latexmk still exits with a PDF when only the bibliography step failed, so without this the compile looks
 * successful while every `\cite` in the PDF is undefined. Kotlin: `BibliographyBackendFailure`.
 */
export interface BibliographyBackendFailure {
  /** The rule's program as latexmk names it: `biber`, `bibtex`, `bibtex8`, ... */
  readonly tool: string;
  /** The tool's own error line, or latexmk's summary of it; `null` when neither said anything useful. */
  readonly detail: string | null;
  /** True when biber never started because its universal binary could not unpack itself with lipo. */
  readonly lipoSelfExtraction: boolean;
  /** The architecture biber tried to unpack (`arm64`, `x86_64`), when `lipoSelfExtraction`. */
  readonly arch?: string | null;
}

export const LIPO_EXPLANATION =
  'TeX Live ships biber for macOS as a universal binary that unpacks its native slice on every run ' +
  'with `lipo -extract_family`, which the lipo in recent Xcode versions no longer accepts. ' +
  'A thin copy made with `lipo <biber> -thin <arch> -output <file>` runs normally.';

/** One readable paragraph for the compile notification and the agent tools. */
export function bibliographyFailureMessage(failure: BibliographyBackendFailure): string {
  if (failure.lipoSelfExtraction) {
    return `Biber could not start, so every citation in the PDF is undefined. ${LIPO_EXPLANATION}`;
  }
  const name = failure.tool.startsWith('biber') ? 'Biber' : 'BibTeX';
  return `${name} failed, so citations in the PDF may be undefined${failure.detail === null ? '.' : `: ${failure.detail}`}`;
}

const TOOLS = 'biber|bibtex8|bibtexu|upbibtex|pbibtex|bibtex';

/** latexmk: `Latexmk: Error return from 'biber report'`. */
const ERROR_RETURN = new RegExp(`Latexmk: Error return from '(${TOOLS})\\b[^']*'`);
/** latexmk's "Collected error summary" entries: `  bibtex report: Bibtex errors: See file 'report.blg'`. */
const SUMMARY_LINE_SOURCE = `^\\s*(${TOOLS}) [^:\\n]+: (.+)$`;
/** What the universal biber prints when its self-extraction fails. */
const LIPO_FAILURE = /biber: extracting (\S+) binary with lipo failed/;
/** biber's own errors, in its stdout and .blg: `[45] Utils.pm:410> ERROR - Cannot find 'refs.bib'!`. */
const BIBER_ERROR = /\bERROR - (.+)$/m;
/** bibtex's own error lines in its .blg; warnings (`Warning--...`) are deliberately not matched. */
const BIBTEX_ERROR =
  /^(I couldn't open .+|I found no .+|.+---line \d+ of file .+|Repeated entry---.+|Illegal, .+)$/m;

const SUMMARY_MARKER = 'Collected error summary';

function summaryLines(summary: string): RegExpMatchArray[] {
  return [...summary.matchAll(new RegExp(SUMMARY_LINE_SOURCE, 'gm'))];
}

/**
 * Reads a latexmk run's output (and the run's `.blg`) for a failed bibliography step; `undefined` when the
 * bibliography step ran cleanly or never ran. `output` is latexmk's stdout and stderr together. `blg` is
 * the bibliography log, which the caller passes only when this run wrote it, so a stale log from an
 * earlier run cannot be blamed. Kotlin: `BibliographyBackendDiagnosis.diagnose`.
 */
export function diagnoseBibliography(
  output: string,
  blg: string | null | undefined,
): BibliographyBackendFailure | undefined {
  const lipo = LIPO_FAILURE.exec(output);
  const markerAt = output.indexOf(SUMMARY_MARKER);
  const summary = markerAt < 0 ? '' : output.slice(markerAt + SUMMARY_MARKER.length);
  const summaries = summaryLines(summary);
  const tool = ERROR_RETURN.exec(output)?.[1] ?? summaries[0]?.[1] ?? (lipo ? 'biber' : undefined);
  if (tool === undefined) return undefined;

  if (tool === 'biber' && lipo) {
    return { tool, detail: lipo[0], lipoSelfExtraction: true, arch: lipo[1] ?? null };
  }
  const ownError =
    tool === 'biber'
      ? ((blg ? BIBER_ERROR.exec(blg) : null) ?? BIBER_ERROR.exec(output))?.[1]
      : (blg ? BIBTEX_ERROR.exec(blg) : null)?.[1];
  const detail = ownError?.trim() ?? summaries.find((m) => m[1] === tool)?.[2]?.trim() ?? null;
  return { tool, detail, lipoSelfExtraction: false };
}

export const BibliographyBackendDiagnosis = { diagnose: diagnoseBibliography };
