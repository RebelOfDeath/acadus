const ANCHOR_PATTERN = /<!--\s*\/?acadus:[^-]*-->/g;

/** Masked text and the anchors it replaced. */
export interface ProtectedAnchors {
  masked: string;
  spans: string[];
}

/**
 * Masks Acadus HTML anchor comments with opaque sentinel tokens before text goes to an AI backend, then
 * restores them afterwards. A leftover of the removed Markdown support: for LaTeX manuscripts it finds
 * nothing to mask, but it stays so the sentinel validation of rewrites keeps working (MAN-20).
 * Kotlin: `AnchorProtector`.
 *
 * Input:  `accuracy was <!--acadus:value id=acc-->92%<!--/acadus:value--> on the test set.`
 * Masked: `accuracy was ⟦A0⟧92%⟦A1⟧ on the test set.`
 */
export const AnchorProtector = {
  protect(text: string): ProtectedAnchors {
    const spans: string[] = [];
    const masked = text.replace(ANCHOR_PATTERN, (match) => {
      const index = spans.length;
      spans.push(match);
      return `⟦A${index}⟧`;
    });
    return { masked, spans };
  },

  restore(maskedText: string, spans: readonly string[]): string {
    let result = maskedText;
    spans.forEach((original, index) => {
      result = result.replaceAll(`⟦A${index}⟧`, () => original);
    });
    return result;
  },
};
