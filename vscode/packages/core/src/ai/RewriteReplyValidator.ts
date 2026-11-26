import type { RewriteOutcome } from './RewriteBackend';

// A leading or trailing code fence: optional language tag, optional newline.
const FENCE_LEADING = /^```[a-zA-Z]*\n?/;
const FENCE_TRAILING = /```\s*$/;
// Anchor placeholders (AnchorProtector) look like ⟦A0⟧; LaTeX placeholders (LaTeXRewriteProtector) look
// like «P1». Both must survive a rewrite unmangled.
const SENTINEL_PATTERN = /⟦[A-Z]\d+⟧|«P\d+»/g;

function sentinelsOf(text: string): Set<string> {
  return new Set(text.match(SENTINEL_PATTERN) ?? []);
}

/** `text` with the first occurrence of `oldValue` replaced by `newValue`, taken literally. */
export function replaceFirst(text: string, oldValue: string, newValue: string): string {
  return text.replace(oldValue, () => newValue);
}

/**
 * Shared reply validation for every rewrite backend: strips the quoting and code fences a model may add,
 * then enforces that the reply keeps the new value and every anchor and LaTeX sentinel present in the
 * masked input. This is the contract `AiRewriteService` relies on to unmask safely.
 * Kotlin: `RewriteReplyValidator`.
 */
export const RewriteReplyValidator = {
  validate(
    rawReply: string | null | undefined,
    maskedSentence: string,
    oldValue: string,
    newValue: string,
  ): RewriteOutcome {
    let reply = rawReply?.trim();
    if (reply !== undefined) {
      if (reply.startsWith('"')) reply = reply.slice(1);
      if (reply.endsWith('"')) reply = reply.slice(0, -1);
      reply = reply.replace(FENCE_LEADING, '').replace(FENCE_TRAILING, '').trim();
    }

    if (reply === undefined || reply === '') {
      return RewriteReplyValidator.degrade(
        maskedSentence,
        oldValue,
        newValue,
        'model returned empty reply',
      );
    }

    // Only require the reply to restate the new value when the old value was literal text in the input. A
    // \acadusvalue{} macro is masked to an opaque placeholder before the model sees it, so a correct
    // rewrite legitimately never spells out the number in prose: the preserved macro renders it after
    // unmasking. Requiring it always would degrade every macro-bound rewrite.
    if (maskedSentence.includes(oldValue) && !reply.includes(newValue)) {
      return RewriteReplyValidator.degrade(
        maskedSentence,
        oldValue,
        newValue,
        'model omitted the new value',
      );
    }

    const output = sentinelsOf(reply);
    const missing = [...sentinelsOf(maskedSentence)].filter((sentinel) => !output.has(sentinel));
    if (missing.length > 0) {
      return RewriteReplyValidator.degrade(
        maskedSentence,
        oldValue,
        newValue,
        `model dropped sentinels: ${missing.join(', ')}`,
      );
    }

    return { kind: 'proposed', sentence: reply };
  },

  /** Substitution fallback: replaces only the first occurrence; returns the sentence unchanged when absent. */
  degrade(
    maskedSentence: string,
    oldValue: string,
    newValue: string,
    reason: string,
  ): RewriteOutcome {
    const sentence = maskedSentence.includes(oldValue)
      ? replaceFirst(maskedSentence, oldValue, newValue)
      : maskedSentence;
    return { kind: 'degraded', sentence, reason };
  },
};
