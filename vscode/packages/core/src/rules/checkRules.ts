import { sha256Hash } from '../node/hash';
import { evaluateRule, type RuleValue } from './evaluateRule';
import { parseRule, type ParsedRule, RuleSyntaxError } from './parseRule';
import { findRules, normalizeSentence, type RuleComment } from './sentences';

/**
 * `holds`, `broken` (the values contradict the rule), `cannot_check` (a value is missing, so nothing is known),
 * `needs_review` (the rule holds, but a person has not accepted it for the sentence as it is now), `invalid`
 * (the rule cannot be read).
 */
export type RuleState = 'holds' | 'broken' | 'cannot_check' | 'needs_review' | 'invalid';

/** A rule that a person accepted for a sentence, as `.acadus/rules.json` stores it. */
export interface AcceptedRule {
  /** The rule with one space between tokens. */
  readonly rule: string;
  /** `sha256:<hex>` of the sentence without comments and with single spaces. */
  readonly sentence: string;
}

/** What a text's rules are tested against. */
export interface RuleContext {
  readonly lookup: (id: string) => RuleValue;
  readonly accepted: readonly AcceptedRule[];
  /** The declared ids in manifest order, for a caller that lists them. */
  readonly ids?: readonly string[];
}

export interface CheckedRule {
  readonly comment: RuleComment;
  readonly state: RuleState;
  /** One or more sentences for a person. Empty when the rule holds and is accepted. */
  readonly message: string;
  /** Values the rule compares that differ but print the same. */
  readonly warnings: readonly string[];
  /** The rule in the form that is stored, or `undefined` when it cannot be read. */
  readonly canonical: string | undefined;
  /** The fingerprint of the sentence, or `undefined` without a sentence. */
  readonly fingerprint: string | undefined;
  readonly ids: readonly string[];
  /** For an `invalid` rule, the offset of the error in the whole text. */
  readonly errorAt: number | undefined;
}

export const ruleMessages = {
  broken: (rule: string, values: string): string =>
    `This claim does not hold: ${rule} (${values}).`,
  alsoChanged: 'The sentence also changed since its rule was accepted.',
  isNew: 'This rule is new. Accept it if it says what the sentence claims.',
  changed:
    'The sentence changed since its rule was accepted. Accept the rule again if it still fits.',
  noSentence: 'No sentence follows this rule.',
  misplaced: 'Put the rule on a line of its own above the sentence.',
} as const;

export function sentenceFingerprint(sentence: string): string {
  return sha256Hash(normalizeSentence(sentence));
}

function describeValues(rule: ParsedRule, lookup: RuleContext['lookup']): string {
  return rule.ids
    .map((id) => {
      const value = lookup(id);
      return `${id} is ${value.kind === 'value' ? value.raw.trim() : 'missing'}`;
    })
    .join(', ');
}

function checkOne(comment: RuleComment, context: RuleContext): CheckedRule {
  const fingerprint =
    comment.sentence === undefined ? undefined : sentenceFingerprint(comment.sentence.text);
  const base = { comment, fingerprint, warnings: [], errorAt: undefined };
  let rule: ParsedRule;
  try {
    rule = parseRule(comment.rule);
  } catch (error) {
    if (!(error instanceof RuleSyntaxError)) throw error;
    return {
      ...base,
      state: 'invalid',
      message: error.message,
      canonical: undefined,
      ids: [],
      errorAt: comment.start + error.position,
    };
  }
  const known = { ...base, canonical: rule.canonical, ids: rule.ids };
  if (comment.misplaced) {
    return {
      ...known,
      state: 'invalid',
      message: ruleMessages.misplaced,
      errorAt: comment.commentStart,
    };
  }
  if (fingerprint === undefined) {
    return { ...known, state: 'cannot_check', message: ruleMessages.noSentence };
  }
  const outcome = evaluateRule(rule, context.lookup);
  if (outcome.result === 'cannot_check') {
    return { ...known, state: 'cannot_check', message: outcome.reasons.join(' ') };
  }
  const entries = context.accepted.filter((entry) => entry.rule === rule.canonical);
  const isAccepted = entries.some((entry) => entry.sentence === fingerprint);
  const { warnings } = outcome;
  if (outcome.result === 'broken') {
    const message = ruleMessages.broken(rule.canonical, describeValues(rule, context.lookup));
    const changed = !isAccepted && entries.length > 0;
    return {
      ...known,
      warnings,
      state: 'broken',
      message: changed ? `${message} ${ruleMessages.alsoChanged}` : message,
    };
  }
  if (isAccepted) return { ...known, warnings, state: 'holds', message: '' };
  return {
    ...known,
    warnings,
    state: 'needs_review',
    message: entries.length > 0 ? ruleMessages.changed : ruleMessages.isNew,
  };
}

/** Tests every rule of a LaTeX text. Pure: no file is read and no model is called. Kotlin: `RuleChecker.check`. */
export function checkRules(text: string, context: RuleContext): CheckedRule[] {
  return findRules(text).map((comment) => checkOne(comment, context));
}
