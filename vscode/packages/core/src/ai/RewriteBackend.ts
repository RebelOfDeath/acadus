/** The result of asking a backend for a rewrite. Kotlin: `RewriteOutcome`. */
export type RewriteOutcome =
  /** The model produced an acceptable rewrite. */
  | { kind: 'proposed'; sentence: string }
  /** Validation failed or no backend was available; `sentence` is the substitution fallback. */
  | { kind: 'degraded'; sentence: string; reason: string };

/** Where a rewrite comes from. Kotlin: `RewriteBackend`. */
export interface RewriteBackend {
  isAvailable(): Promise<boolean>;
  /**
   * `maskedSentence` has anchor and LaTeX sentinels replaced with opaque tokens. The returned sentence must
   * preserve every token present in the input.
   *
   * `context` is the surrounding paragraph when `acadus.ai.context` is `paragraph`; implementations may
   * ignore it.
   *
   * `valueContext`, when present, describes every other `\acadusvalue{}` referenced in `maskedSentence`
   * besides the one this call is about (old to new for ids that also changed in this run, or the current
   * value for ids that did not), so the model can judge relational claims ("X closely matches Y") instead
   * of leaving them unchanged for lack of information. It is needed for correctness, so it is not gated by
   * a style preference.
   */
  propose(request: {
    maskedSentence: string;
    oldValue: string;
    newValue: string;
    context?: string | null;
    valueContext?: string | null;
  }): Promise<RewriteOutcome>;
}
