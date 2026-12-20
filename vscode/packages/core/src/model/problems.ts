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
