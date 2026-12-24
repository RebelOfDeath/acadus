import { readFileSync } from 'node:fs';
import { fixturePath } from '@acadus/test-fixtures';
import { describe, expect, it } from 'vitest';
import {
  checkRules,
  rewordingOf,
  type RuleContext,
  type RuleValue,
  sentencesToReword,
  wordingMessage,
  type WordingReply,
} from '../../src/rules';

/** The cases that both implementations run. Kotlin: `WordingCasesTest`. */
interface Cases {
  values: Record<string, { raw: string; shown: string }>;
  messages: { name: string; text: string; message: string }[];
  rewordings: {
    name: string;
    text: string;
    reply: WordingReply | null;
    /** The whole text after the proposal was applied. */
    result?: string;
    reason?: string;
  }[];
}

const cases = JSON.parse(
  readFileSync(fixturePath('text-rules', 'wording-cases.json'), 'utf8'),
) as Cases;
const lookup = (id: string): RuleValue => {
  const value = Object.hasOwn(cases.values, id) ? cases.values[id] : undefined;
  return value ? { kind: 'value', ...value } : { kind: 'unknown' };
};
const context: RuleContext = { lookup, accepted: [], ids: Object.keys(cases.values) };

describe('wording cases', () => {
  it.each(cases.messages)('message: $name', ({ text, message }) => {
    const items = sentencesToReword(text, checkRules(text, context));
    expect(wordingMessage(items, context.ids ?? [], lookup)).toBe(message);
  });

  it.each(cases.rewordings)('rewording: $name', ({ text, reply, result, reason }) => {
    const [item] = sentencesToReword(text, checkRules(text, context));
    if (!item) throw new Error('no broken rule');
    const reworded = rewordingOf(item, reply ?? undefined, context);
    if ('reason' in reworded) expect({ reason: reworded.reason }).toEqual({ reason });
    else expect(text.slice(0, item.start) + reworded.text + text.slice(item.end)).toBe(result);
  });
});
