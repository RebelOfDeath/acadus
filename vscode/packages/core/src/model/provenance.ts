import type { JsonObject, JsonValue } from './json';

/**
 * What an artifact is: a figure file or a value read out of a file.
 * Kotlin: `ArtifactKind` in `model/ProvenanceModel.kt` (serialised as `figure` and `value`).
 */
export type ArtifactKind = 'figure' | 'value';

/**
 * One entry of a producer's `tests` declaration: the idea version in an acadus-kb knowledge base
 * that the producer's runs speak to. `kb` is the knowledge base's id and may be left out.
 * Kotlin: `ProducerTest` in `model/ProvenanceModel.kt`.
 */
export interface ProducerTest {
  kb?: string | null;
  idea: string;
  version: number;
}

/**
 * A declared artifact of a producer. Also the shape inside run records and exports.
 * Kotlin: `ArtifactDecl` in `model/ProvenanceModel.kt`.
 */
export interface ArtifactDecl {
  id: string;
  kind: ArtifactKind;
  path: string;
  selector?: string | null;
  format?: string | null;
}

/**
 * A producer as the manifest declares it, with the defaults of the Kotlin class filled in.
 * Properties with a default are required here: the parser fills them. In `graph.json` the
 * default-valued properties are left out (see `graphProducerSchema`).
 * Kotlin: `Producer` in `model/ProvenanceModel.kt`.
 */
export interface Producer {
  id: string;
  /** Empty for a producer whose `run:` block is not a python block. */
  script: string;
  /** `project` unless the manifest names another interpreter. */
  interpreter: string;
  inputs: string[];
  artifacts: ArtifactDecl[];
  args: string[];
  env: Record<string, string>;
  cwd?: string | null;
  /** The idea versions this producer's runs test (`tests`). */
  tests: ProducerTest[];
  /** Manifest version 2: the `run:` block as written. */
  run?: JsonObject | null;
  /** Manifest version 2: declared parameters as written. */
  params?: JsonObject | null;
  /** Manifest version 2: `args`, `env`, or `both`. */
  paramsStyle?: string | null;
  /** Manifest version 2: the producer's default target. */
  target?: string | null;
}

function primitiveText(value: JsonValue | undefined): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return undefined;
}

/** `python` unless a `run:` block names another kind. Kotlin: `Producer.runKind`. */
export function producerRunKind(producer: Pick<Producer, 'run'>): string {
  return primitiveText(producer.run?.['kind']) ?? 'python';
}

/** True when the built-in runner can run the producer: a Python script. Kotlin: `Producer.runsOnBuiltIn`. */
export function producerRunsOnBuiltIn(producer: Pick<Producer, 'run' | 'script'>): boolean {
  return producerRunKind(producer) === 'python' && producer.script.length > 0;
}

/** What to show for what the producer runs. Kotlin: `Producer.runSummary`. */
export function producerRunSummary(producer: Pick<Producer, 'run' | 'script'>): string {
  if (producer.script.length > 0) return producer.script;
  const kind = producerRunKind(producer);
  if (kind === 'command') {
    const argv = producer.run?.['argv'];
    const joined = Array.isArray(argv)
      ? argv.map((part) => primitiveText(part) ?? '').join(' ')
      : undefined;
    const shell = primitiveText(producer.run?.['shell']);
    // Kotlin's `take(60)` counts UTF-16 code units, as `slice` does.
    return (joined ?? shell ?? 'command').slice(0, 60);
  }
  return kind;
}

/**
 * A place in a manuscript file where an artifact is used.
 * Kotlin: `Binding` in `model/ProvenanceModel.kt`.
 */
export interface Binding {
  artifactId: string;
  manuscriptPath: string;
  startOffset: number;
  endOffset: number;
  kind: ArtifactKind;
  renderedText?: string | null;
}

/**
 * What was recorded when a producer last ran. `producedAtCommit` and `producedAtIso` are
 * required-but-nullable in `graph.json`; the other two are left out when they hold their default.
 * Kotlin: `Fingerprint` in `model/ProvenanceModel.kt`.
 */
export interface Fingerprint {
  producerId: string;
  inputsHash: string;
  outputsHash: Record<string, string>;
  producedAtCommit: string | null;
  producedAtIso: string | null;
  /** True if the working tree was dirty at production time. Default false. */
  producedDirty: boolean;
  /** Which fingerprint rules produced `inputsHash`: 1 (absent in old files) or 2. */
  fingerprintVersion: number;
}

/** Producers, bindings and fingerprints of a project. Kotlin: `ProvenanceGraph`. */
export interface ProvenanceGraph {
  producers: Producer[];
  bindings: Binding[];
  fingerprints: Record<string, Fingerprint>;
}

/** Why an artifact counts as stale. Kotlin: `StaleReason` (names kept; never serialised). */
export type StaleReason =
  | 'NONE'
  | 'INPUT_CHANGED'
  | 'OUTPUT_MISSING'
  | 'NEVER_PRODUCED'
  | 'VALUE_MISMATCH'
  | 'OUTPUT_DRIFTED'
  | 'FINGERPRINT_VERSION';

/** Every {@link StaleReason}, in the order of the Kotlin enum. */
export const STALE_REASONS: readonly StaleReason[] = [
  'NONE',
  'INPUT_CHANGED',
  'OUTPUT_MISSING',
  'NEVER_PRODUCED',
  'VALUE_MISMATCH',
  'OUTPUT_DRIFTED',
  'FINGERPRINT_VERSION',
];

/** The freshness of one artifact. Kotlin: `StaleStatus`. */
export interface StaleStatus {
  artifactId: string;
  reason: StaleReason;
}
