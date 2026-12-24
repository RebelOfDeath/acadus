import type { ExecutionResult } from '../model/execution';
import type { JsonObject } from '../model/json';
import type { ManifestProblem } from '../model/problems';
import type { PropagationResult } from '../model/propagation';
import type {
  ArtifactDecl,
  Binding,
  Fingerprint,
  Producer,
  ProvenanceGraph,
  StaleStatus,
} from '../model/provenance';
import type { EnvironmentIdentity } from '../model/runRecord';
import type { Operation } from './progress';
import { serviceKey } from './workspace';

/**
 * Ports of the services that more than one workstream depends on. Each interface is the part of the Kotlin
 * service that other code calls, with the methods that read files made asynchronous. The workstream named in
 * the comment implements it and registers it under the key; everyone else codes against the interface, so
 * workstreams do not wait for each other's merges.
 *
 * The interfaces are owned by the lead like the rest of `contracts/`: an implementer that needs another
 * method asks for it. Other services (LaTeX, Zotero, Overleaf, knowledge base, experiments) are not ported
 * here because only one workstream or the extension uses them; add a port when a second user appears.
 */

/** C2. Kotlin: `ProvenanceGraphService`. The graph of producers, artifacts, bindings and fingerprints. */
export interface ProvenanceGraphService {
  /** The graph as last built. In memory, so synchronous. */
  graph(): ProvenanceGraph;
  /** Problems found by the last `rebuild` (manifest, duplicate ids, unreadable cache). */
  problems(): readonly ManifestProblem[];
  /** Read the manifest, run records and manuscript again and replace the graph. Raises `graphRebuilt`. */
  rebuild(): Promise<ProvenanceGraph>;
  producerForArtifact(artifactId: string): Producer | undefined;
  artifactDecl(artifactId: string): ArtifactDecl | undefined;
  bindingsForArtifact(artifactId: string): Binding[];
  /** Producers whose declared inputs include `changedPath`, directly or through other producers. */
  dependentsOf(changedPath: string): Set<string>;
  /** Artifact ids affected by a change to `changedPath`. */
  affectedBy(changedPath: string): Set<string>;
  /** Producer id to the producers downstream of it: those with an input equal to the path of one of its artifacts. */
  producerDag(): Map<string, Set<string>>;
  /** `ids` in dependency order (producers before their dependents). */
  topologicalOrder(ids: ReadonlySet<string>): string[];
  /** Store the fingerprint of a run and persist `.acadus/graph.json`. */
  updateFingerprint(producerId: string, fingerprint: Fingerprint): Promise<void>;
}
export const ProvenanceGraphServiceKey =
  serviceKey<ProvenanceGraphService>('acadus.provenanceGraph');

/** C2. Kotlin: `StalenessDetector`. */
export interface StalenessDetector {
  statusFor(artifactId: string, fresh?: boolean): Promise<StaleStatus>;
  /** Every artifact that is not fresh. */
  allStale(): Promise<StaleStatus[]>;
  recomputeAll(): Promise<void>;
  /** The result of the last computation. In memory. */
  lastKnownStale(): StaleStatus[];
  invalidateSnapshotForProducer(producerId: string): void;
  /** Recompute what `changedPaths` (project-relative, `/`) can affect. Raises `stalenessUpdated`. */
  recomputeAfterChange(changedPaths: ReadonlySet<string>): Promise<StaleStatus[]>;
}
export const StalenessDetectorKey = serviceKey<StalenessDetector>('acadus.staleness');

/** C1. Kotlin: `FingerprintService`, the part that other services call. Rules: `docs/agents/exp/run-format.md` of acadus-exp. */
export interface FingerprintService {
  /** The inputs hash of `producer` under the current rules (fingerprint version 2). */
  inputsHash(
    producer: Producer,
    options?: {
      environment?: EnvironmentIdentity;
      params?: JsonObject | null;
      seed?: number | null;
    },
  ): Promise<string>;
  /** Whether `fingerprint` still matches `producer`, checked under the rules that wrote it. */
  inputsHashMatches(producer: Producer, fingerprint: Fingerprint): Promise<boolean>;
  /** `sha256:<hex>` of the artifact's file, or the hash of its selected value, as the artifact kind says. */
  outputHash(artifact: ArtifactDecl): Promise<string>;
  /** The value of a value artifact as it is written into the manuscript, or `undefined`. */
  extractFormattedValue(artifact: ArtifactDecl): Promise<string | undefined>;
  /** The value of a value artifact as its file holds it, before the display format, or `undefined`. */
  extractRawValue(artifact: ArtifactDecl): Promise<string | undefined>;
  /** Forget cached file hashes. */
  invalidateCache(): void;
}
export const FingerprintServiceKey = serviceKey<FingerprintService>('acadus.fingerprint');

/** What to run. Kotlin: `RunRequest`. */
export interface RunRequest {
  producer: Producer;
  /** acadus-exp target name; the built-in runner takes none. */
  target?: string | null;
  /** `--param name=value` overrides; the built-in runner takes none. */
  params?: Readonly<Record<string, string>>;
  seed?: number | null;
}

/** C5. Kotlin: `ProducerRunner`. `built-in` or `acadus-exp`. */
export interface ProducerRunner {
  readonly id: string;
  run(request: RunRequest, operation: Operation): Promise<ExecutionResult>;
}

/** C5. Kotlin: `ExecutionService`. Picks the runner from settings and never falls back on its own. */
export interface ExecutionService {
  /** `acadus-exp` or `built-in`, from the settings. */
  runnerKind(): 'acadus-exp' | 'built-in';
  runner(): ProducerRunner;
  /** Run a producer on the target last chosen for it. The entry point of propagation; tests replace it. */
  runScript(producer: Producer, operation: Operation): Promise<ExecutionResult>;
  runProducer(request: RunRequest, operation: Operation): Promise<ExecutionResult>;
}
export const ExecutionServiceKey = serviceKey<ExecutionService>('acadus.execution');

/** C3. Kotlin: `PropagationService`. */
export interface PropagationService {
  /** Run `producerId` and propagate what it wrote. */
  regenerateProducer(
    producerId: string,
    operation: Operation,
    options?: {
      target?: string | null;
      params?: Readonly<Record<string, string>>;
      seed?: number | null;
    },
  ): Promise<PropagationResult>;
  /** Propagate from the outputs on disk without running the script. */
  propagateOnly(producerId: string, operation: Operation): Promise<PropagationResult>;
  /** Regenerate every stale producer in dependency order. */
  regenerateAllStale(
    operation: Operation,
    options?: { target?: string | null },
  ): Promise<PropagationResult[]>;
  /** Write the generated values file when it is missing. */
  ensureValuesFileWritten(): Promise<void>;
}
export const PropagationServiceKey = serviceKey<PropagationService>('acadus.propagation');

/** C4. Kotlin: `AiRewriteService`. */
export interface AiRewriteService {
  /** Propose a new sentence for the text that quoted `oldValue` when the value became `newValue`. */
  proposeRewrite(request: {
    sentence: string;
    oldValue: string;
    newValue: string;
    isLaTeX?: boolean;
    /** The surrounding paragraph. Used only when `acadus.ai.context` is `paragraph`. */
    paragraph?: string | null;
    /** Lines describing the other tracked values in `sentence`. */
    valueContext?: string | null;
  }): Promise<string>;
  /** Whether a rewrite backend is usable. */
  isAvailable(): Promise<boolean>;
}
export const AiRewriteServiceKey = serviceKey<AiRewriteService>('acadus.aiRewrite');

/** A sentence with its protected spans replaced by `«P1»`, `«P2»`, ... Kotlin: `ProtectedSentence`. */
export interface ProtectedSentence {
  masked: string;
  /** Placeholder to the text it replaced, in replacement order. */
  spans: ReadonlyMap<string, string>;
  /** The sentence is entirely math, so no model should see it. */
  isFullyMath: boolean;
}

/**
 * Masks the parts of a LaTeX sentence that a rewrite must not change (math, citations, references,
 * `\acadusvalue`, other commands) and puts them back afterwards. C3 implements it (parity items RWR-07,
 * MAN-19) and registers it under {@link LatexRewriteProtectorKey}; the AI rewrite service (C4) uses it. Until
 * one is registered, a LaTeX rewrite is never sent to a model: the service substitutes the value instead.
 * Kotlin: `LaTeXRewriteProtector`.
 */
export interface LatexRewriteProtector {
  protect(sentence: string): ProtectedSentence;
  restore(rewritten: string, spans: ReadonlyMap<string, string>): string;
}
export const LatexRewriteProtectorKey = serviceKey<LatexRewriteProtector>(
  'acadus.latex.rewriteProtector',
);

/** What a manifest write did. Kotlin: `ManifestWriteService.WriteOutcome`. */
export interface ManifestWriteOutcome {
  producerId: string;
  artifactId: string;
  created: boolean;
  problems: string[];
}

/** C2. Kotlin: `ManifestWriteService`. Writes keep unknown keys and replace the file atomically. */
export interface ManifestWriteService {
  declareArtifact(request: {
    script: string;
    producerId?: string | null;
    artifact: ArtifactDecl;
    extraInputs?: readonly string[];
  }): Promise<ManifestWriteOutcome>;
  registerProducer(producer: Producer): Promise<ManifestWriteOutcome>;
  declareExperimentValue(request: {
    producerId: string;
    runBlock: JsonObject;
    inputs: readonly string[];
    artifact: ArtifactDecl;
  }): Promise<ManifestWriteOutcome>;
  /** Point `artifactId` at another file (and selector). `false` when no producer declares it. */
  repointArtifact(artifactId: string, path: string, selector?: string | null): Promise<boolean>;
}
export const ManifestWriteServiceKey = serviceKey<ManifestWriteService>('acadus.manifestWrite');
