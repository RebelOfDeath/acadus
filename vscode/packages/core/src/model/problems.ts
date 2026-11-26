import type { Binding, Producer } from './provenance';

/** A problem found while parsing manuscript bindings. Kotlin: `BindingProblem` in `model/BindingProblem.kt`. */
export interface BindingProblem {
  message: string;
  file: string;
  /** Default 0. */
  offset: number;
}

/** Kotlin: `BindingParseResult`. */
export interface BindingParseResult {
  bindings: Binding[];
  problems: BindingProblem[];
}

/** A problem found while reading the manifest or run records. Kotlin: `ManifestProblem` in `model/ManifestProblem.kt`. */
export interface ManifestProblem {
  message: string;
  path?: string | null;
}

/** Kotlin: `ManifestParseResult`. */
export interface ManifestParseResult {
  producers: Producer[];
  problems: ManifestProblem[];
}

/** A value whose rendered text differs from the artifact's. Kotlin: `GroundingProblem` in `model/GroundingProblem.kt`. */
export interface GroundingProblem {
  binding: Binding;
  expected: string;
  actual: string;
}

/** A citation key that did not resolve, with the reason. Kotlin: `UnresolvedCitation`. */
export interface UnresolvedCitation {
  key: string;
  reason: string;
}

/**
 * The result of a citation check. Kotlin: `CitationReport`.
 * `failure` is set when the check itself did not run to completion, so `checked` and `unresolved` mean nothing.
 */
export interface CitationReport {
  checked: number;
  /** Keys only, for backwards-compatible display. */
  unresolved: string[];
  unresolvedDetails: UnresolvedCitation[];
  warnings: string[];
  raw: string;
  failure?: string | null;
}

/** A report for a check that failed to run. Kotlin: `CitationReport.failed`. */
export function failedCitationReport(reason: string): CitationReport {
  return {
    checked: 0,
    unresolved: [],
    unresolvedDetails: [],
    warnings: [],
    raw: reason,
    failure: reason,
  };
}
