import { readFileSync } from 'node:fs';
import { fixturePath } from '@acadus/test-fixtures';
import { describe, expect, it } from 'vitest';
import {
  batchesOf,
  checkMessage,
  type CheckParagraph,
  type CheckReplyFinding,
  findingsOf,
  insertRules,
  normalizeSentence,
  paragraphKey,
  paragraphsToCheck,
  type RuleValue,
  type StoredFinding,
} from '../../src/rules';

/** The cases that this port and the Kotlin plugin (`TextCheckCasesTest`) share. */
interface Cases {
  values: Record<string, 'missing' | 'figure' | { raw: string; shown: string }>;
  paragraphs: {
    text: string[];
    paragraphs: {
      start: number;
      end: number;
      ids: string[];
      key: string;
      sentences: { text: string; rules: string[] }[];
    }[];
  }[];
  /** The message for the paragraphs of the first text. */
  message: { ids: string[]; lines: string[] };
  /** A reply to that message. */
  reply: { findings: CheckReplyFinding[]; expected: StoredFinding[][]; unusable: number };
  batches: { count: number; characters: number; batches: number[] }[];
  insert: {
    name: string;
    text: string[];
    items: { sentence: string; rule: string }[];
    placed: boolean[];
    result: string[];
  }[];
}

const cases = JSON.parse(
  readFileSync(fixturePath('text-rules', 'check-cases.json'), 'utf8'),
) as Cases;

const lookup = (id: string): RuleValue => {
  const value = Object.hasOwn(cases.values, id) ? cases.values[id] : undefined;
  if (value === undefined) return { kind: 'unknown' };
  return typeof value === 'string' ? { kind: value } : { kind: 'value', ...value };
};
const read = (text: readonly string[]): CheckParagraph[] =>
  paragraphsToCheck(text.join('\n'), (id) => lookup(id).kind === 'value');

describe('shared cases of Check text', () => {
  it.each(cases.paragraphs)('finds the paragraphs of $text', ({ text, paragraphs }) => {
    expect(
      read(text).map((p) => ({
        start: p.start,
        end: p.end,
        ids: p.ids,
        key: paragraphKey(p, lookup),
        sentences: p.sentences.map((s) => ({ text: normalizeSentence(s.text), rules: s.rules })),
      })),
    ).toEqual(paragraphs);
  });

  const batch = read(cases.paragraphs[0]?.text ?? []);

  it('writes the message', () => {
    expect(checkMessage(batch, cases.message.ids, lookup).split('\n')).toEqual(cases.message.lines);
  });

  it('keeps the findings of a reply that can be tested', () => {
    expect(findingsOf(cases.reply.findings, batch, lookup)).toEqual({
      findings: cases.reply.expected,
      unusable: cases.reply.unusable,
    });
  });

  it.each(cases.batches)('groups $count paragraphs of $characters', (c) => {
    const paragraph = { text: 'x'.repeat(c.characters) } as CheckParagraph;
    const items = Array.from({ length: c.count }, () => ({ paragraph }));
    expect(batchesOf(items).map((b) => b.length)).toEqual(c.batches);
  });

  it.each(cases.insert)('writes a rule: $name', ({ text, items, placed, result }) => {
    let joined = text.join('\n');
    const insertion = insertRules(joined, items);
    for (const edit of [...insertion.edits].reverse()) {
      joined = joined.slice(0, edit.start) + edit.newText + joined.slice(edit.end);
    }
    expect({ placed: insertion.placed, result: joined.split('\n') }).toEqual({ placed, result });
  });
});
