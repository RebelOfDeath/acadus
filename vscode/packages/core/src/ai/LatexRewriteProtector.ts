import { serviceKey } from '../contracts';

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
 * `\acadusvalue`, other commands) and puts them back afterwards. Kotlin: `LaTeXRewriteProtector`.
 *
 * Workstream C3 owns the implementation (parity items RWR-07, MAN-19) and registers it under
 * {@link LatexRewriteProtectorKey}. The rewrite service only needs this interface. Until a protector is
 * registered, a LaTeX rewrite is never sent to a model: the service substitutes the value instead.
 */
export interface LatexRewriteProtector {
  protect(sentence: string): ProtectedSentence;
  restore(rewritten: string, spans: ReadonlyMap<string, string>): string;
}

export const LatexRewriteProtectorKey = serviceKey<LatexRewriteProtector>(
  'acadus.latex.rewriteProtector',
);
