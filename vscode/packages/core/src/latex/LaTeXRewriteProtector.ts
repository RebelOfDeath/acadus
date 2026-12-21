import type { LatexRewriteProtector, ProtectedSentence } from '../contracts';

/**
 * Masks the parts of a LaTeX passage that a rewrite must not change (math, citations, references,
 * `\acadusvalue` macros, other commands) with placeholders `«P1»`, `«P2»`, ..., and puts them back after
 * the model answered. Kotlin: `engine/latex/LaTeXRewriteProtector`. Registered as the
 * `LatexRewriteProtector` port that the AI rewrite service (C4) uses.
 */

const DISPLAY_MATH_BRACKET = /\\\[.+?\\\]/gs;
const DISPLAY_MATH_ENV =
  /\\begin\{(equation\*?|align\*?|gather\*?|multline\*?|displaymath)\}.*?\\end\{\1\}/gs;
const INLINE_MATH_PAREN = /\\\(.+?\\\)/gs;
const INLINE_MATH_DOLLAR = /(?<!\\)\$(?!\$).+?(?<!\\)\$/gs;
const CITE_COMMANDS =
  /\\(?:cite|parencite|textcite|autocite|citeauthor|citeyear|citealt|citep|citet)\s*(?:\[[^\]]*\])?\s*\{[^}]+\}/g;
const REF_COMMANDS = /\\(?:ref|eqref|cref|Cref|pageref|autoref|nameref|label)\s*\{[^}]+\}/g;
const ACADUS_MACROS = /\\acadusvalue\s*\{[^}]+\}/g;
const GENERIC_COMMANDS = /\\[a-zA-Z]+\s*(?:\[[^\]]*\])?\s*\{[^}]*\}/g;
const WHOLE_MATH_ENV = /^\\begin\{(equation\*?|align\*?|gather\*?|displaymath)\}.*\\end\{\1\}$/s;

function isEntirelyMathMode(sentence: string): boolean {
  const trimmed = sentence.trim();
  if (trimmed.startsWith('$') && trimmed.endsWith('$') && trimmed.length > 2) {
    const inner = trimmed.slice(1, -1);
    if (!inner.includes('$')) return true;
  }
  if (trimmed.startsWith('\\[') && trimmed.endsWith('\\]')) return true;
  if (trimmed.startsWith('\\(') && trimmed.endsWith('\\)')) return true;
  return WHOLE_MATH_ENV.test(trimmed);
}

export const LaTeXRewriteProtector: LatexRewriteProtector = {
  /** Replace the protected spans by placeholders. Patterns run in a fixed order, so numbering follows pattern order. */
  protect(sentence: string): ProtectedSentence {
    if (isEntirelyMathMode(sentence)) {
      return { masked: sentence, spans: new Map(), isFullyMath: true };
    }
    let masked = sentence;
    const spans = new Map<string, string>();
    let counter = 0;
    const replaceSpans = (pattern: RegExp): void => {
      masked = masked.replace(pattern, (match) => {
        counter++;
        const placeholder = `«P${counter}»`;
        spans.set(placeholder, match);
        return placeholder;
      });
    };
    replaceSpans(DISPLAY_MATH_ENV);
    replaceSpans(DISPLAY_MATH_BRACKET);
    replaceSpans(INLINE_MATH_PAREN);
    replaceSpans(INLINE_MATH_DOLLAR);
    replaceSpans(CITE_COMMANDS);
    replaceSpans(REF_COMMANDS);
    replaceSpans(ACADUS_MACROS);
    replaceSpans(GENERIC_COMMANDS);
    return { masked, spans, isFullyMath: false };
  },

  /**
   * Put the original spans back. A replacement function keeps `$` in the original from being read as a pattern.
   * The spans go back last masked first: a later pattern can mask a span that already holds a placeholder
   * (`\textbf{«P1»}` around a masked `\acadusvalue`), and restoring the outer span first brings the inner
   * placeholder back into the text before its turn comes.
   */
  restore(rewritten: string, spans: ReadonlyMap<string, string>): string {
    let result = rewritten;
    for (const [placeholder, original] of [...spans].reverse()) {
      result = result.replaceAll(placeholder, () => original);
    }
    return result;
  },
};
