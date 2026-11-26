import type { ExecutionResult } from './execution';
import type { Binding } from './provenance';

/** One artifact after a run: whether its hash changed. Kotlin: `ArtifactUpdate` in `model/PropagationResult.kt`. */
export interface ArtifactUpdate {
  artifactId: string;
  oldHash: string | null;
  newHash: string;
  changed: boolean;
}

/**
 * A rewrite the AI backend proposed for the sentence around a binding.
 * Kotlin: `ProposedRewrite`. `manuscriptPath` defaults to the binding's path and the offsets to -1
 * in Kotlin; here the producer of the value supplies all of them.
 */
export interface ProposedRewrite {
  binding: Binding;
  originalSentence: string;
  proposedSentence: string;
  manuscriptPath: string;
  sentenceStartOffset: number;
  sentenceEndOffset: number;
}

/** The outcome of regenerating one producer and propagating it. Kotlin: `PropagationResult`. */
export interface PropagationResult {
  producerId: string;
  executed: ExecutionResult;
  updatedArtifacts: ArtifactUpdate[];
  proposedRewrites: ProposedRewrite[];
  /** How many passages the rewrite backend was asked about, whether or not it proposed a change. Default 0. */
  rewriteAttempts: number;
  /** Set when the producer was deliberately not run (an upstream producer failed); `executed` is then a placeholder. */
  notRunReason?: string | null;
}
