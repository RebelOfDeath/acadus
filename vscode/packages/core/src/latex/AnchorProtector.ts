/**
 * Masks Acadus HTML anchor comments with opaque sentinel tokens before text goes to an AI backend and
 * restores them afterwards. A leftover of the removed Markdown support: LaTeX manuscripts contain no such
 * comments, so for them it masks nothing. Kotlin: `engine/AnchorProtector`.
 *
 * Input `accuracy was <!--acadus:value id=acc-->92%<!--/acadus:value--> on the test set.` becomes
 * `accuracy was ⟦A0⟧92%⟦A1⟧ on the test set.`
 */
const ANCHOR_PATTERN = /<!--\s*\/?acadus:[^-]*-->/g;

export interface ProtectedAnchors {
  readonly masked: string;
  readonly spans: readonly string[];
}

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
