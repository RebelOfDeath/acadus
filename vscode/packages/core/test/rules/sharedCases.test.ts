import { readFileSync } from 'node:fs';
import { fixturePath } from '@acadus/test-fixtures';
import { describe, expect, it } from 'vitest';
import {
  type AcceptedRule,
  checkRules,
  evaluateRule,
  formatRules,
  lineAt,
  normalizeSentence,
  parseRule,
  parseRules,
  RuleSyntaxError,
  type RuleValue,
  sentencesIn,
} from '../../src/rules';

/** The cases that this port and the Kotlin plugin (`TextRuleCasesTest`) share. */
interface Cases {
  values: Record<string, 'missing' | 'figure' | { raw: string; shown: string }>;
  syntax: { rule: string; canonical?: string; ids?: string[]; error?: string; position?: number }[];
  evaluate: { rule: string; result: string; warnings?: string[]; reasons?: string[] }[];
  sentences: { text: string[]; sentences: string[] }[];
  texts: {
    name: string;
    text: string[];
    accepted: AcceptedRule[];
    rules: {
      line: number;
      state: string;
      message: string;
      sentence: string | null;
      errorAt?: number;
    }[];
  }[];
  store: { accepted: AcceptedRule[]; file: string }[];
}

const cases = JSON.parse(readFileSync(fixturePath('text-rules', 'cases.json'), 'utf8')) as Cases;

const lookup = (id: string): RuleValue => {
  const value = Object.hasOwn(cases.values, id) ? cases.values[id] : undefined;
  if (value === undefined) return { kind: 'unknown' };
  return typeof value === 'string' ? { kind: value } : { kind: 'value', ...value };
};

describe('shared text rule cases', () => {
  it.each(cases.syntax)('reads "$rule"', ({ rule, canonical, ids, error, position }) => {
    if (error === undefined) {
      const parsed = parseRule(rule);
      expect({ canonical: parsed.canonical, ids: parsed.ids }).toEqual({ canonical, ids });
      expect(parseRule(parsed.canonical).canonical).toBe(canonical);
      return;
    }
    let caught: unknown;
    try {
      parseRule(rule);
    } catch (thrown) {
      caught = thrown;
    }
    expect(caught).toBeInstanceOf(RuleSyntaxError);
    const { message, position: at } = caught as RuleSyntaxError;
    expect({ message, at }).toEqual({ message: error, at: position });
  });

  it.each(cases.evaluate)('tests "$rule": $result', ({ rule, ...expected }) => {
    expect(evaluateRule(parseRule(rule), lookup)).toEqual(expected);
  });

  it.each(cases.sentences)('splits $text', ({ text, sentences }) => {
    const joined = text.join('\n');
    const found = sentencesIn(joined, 0, joined.length);
    expect(found.map((span) => normalizeSentence(span.text))).toEqual(sentences);
    for (const span of found) expect(joined.slice(span.start, span.end)).toBe(span.text);
  });

  it.each(cases.texts)('checks: $name', ({ text, accepted, rules }) => {
    const joined = text.join('\n');
    const checked = checkRules(joined, { lookup, accepted }).map((rule) => ({
      line: lineAt(joined, rule.comment.commentStart),
      state: rule.state,
      message: rule.message,
      sentence: rule.comment.sentence ? normalizeSentence(rule.comment.sentence.text) : null,
      ...(rule.errorAt === undefined ? {} : { errorAt: rule.errorAt }),
    }));
    expect(checked).toEqual(rules);
  });

  it.each(cases.store)('writes the accepted rules', ({ accepted, file }) => {
    expect(formatRules(accepted)).toBe(file);
    expect(formatRules(parseRules(file) ?? [])).toBe(file);
  });
});
