import { sha256Hash } from '../node/hash';
import { evaluateRule, type RuleValue } from './evaluateRule';
import { parseRule, RuleSyntaxError } from './parseRule';
import { findRules, normalizeSentence, sentencesIn, type TextSpan } from './sentences';

/**
 * The parts of Check text that read no file and call no model: which paragraphs to read, what the model is told,
 * what its reply means, and where a rule goes. Kotlin: `engine/rules/TextCheck.kt`.
 */

/** Raised when the question changes, so that every paragraph is read again. */
const KEY_VERSION = 1;
/** Paragraphs in one model call. */
export const BATCH_PARAGRAPHS = 15;
/** A call holds at most this much manuscript text, unless one paragraph alone is longer. */
export const BATCH_CHARACTERS = 30_000;
/** At most this many values are listed in a call: those of the paragraphs, then the others. */
export const MAX_VALUES = 300;

const VALUE_MACRO = /\\acadusvalue\s*\{([A-Za-z0-9_]+)\}/g;

export interface CheckSentence extends TextSpan {
  /** The rules above the sentence, in the stored form. */
  readonly rules: readonly string[];
}

export interface CheckParagraph extends TextSpan {
  readonly sentences: readonly CheckSentence[];
  /** The tracked values the paragraph uses, in order. */
  readonly ids: readonly string[];
}

function canonicalOf(rule: string): string | undefined {
  try {
    return parseRule(rule).canonical;
  } catch (error) {
    if (error instanceof RuleSyntaxError) return undefined;
    throw error;
  }
}

/** The paragraphs of a LaTeX text (between blank lines) that use a tracked value. */
export function paragraphsToCheck(
  text: string,
  isValue: (id: string) => boolean,
): CheckParagraph[] {
  if (!text.includes('\\acadusvalue')) return [];
  const rules = findRules(text);
  const paragraphs: CheckParagraph[] = [];
  const blank = /\n[ \t\r]*\n/g;
  for (let start = 0; start <= text.length;) {
    const match = blank.exec(text);
    const end = match ? match.index : text.length;
    const sentences = sentencesIn(text, start, end);
    const uses = sentences.map((s) => normalizeSentence(s.text)).join('\n');
    const ids = [
      ...new Set([...uses.matchAll(VALUE_MACRO)].map((m) => m[1] as string).filter(isValue)),
    ];
    if (ids.length > 0) {
      paragraphs.push({
        text: text.slice(start, end),
        start,
        end,
        ids,
        sentences: sentences.map((sentence) => ({
          ...sentence,
          rules: rules
            .filter((rule) => rule.sentence?.start === sentence.start && !rule.misplaced)
            .map((rule) => canonicalOf(rule.rule))
            .filter((rule) => rule !== undefined),
        })),
      });
    }
    if (!match) break;
    // The second line break may open the next blank line.
    blank.lastIndex = match.index + match[0].length - 1;
    start = match.index + match[0].length;
  }
  return paragraphs;
}

/**
 * What a paragraph was read as: its text without comments and the values it uses. The same key means that a new
 * reading would answer the same question, so rules added above a sentence do not count as a change.
 */
export function paragraphKey(paragraph: CheckParagraph, lookup: (id: string) => RuleValue): string {
  const values = paragraph.ids.map((id) => {
    const value = lookup(id);
    return `${id}=${value.kind === 'value' ? value.raw.trim() : 'missing'}`;
  });
  const sentences = paragraph.sentences.map((sentence) => normalizeSentence(sentence.text));
  return sha256Hash([`v${KEY_VERSION}`, ...values, ...sentences].join('\n'));
}

/** Groups paragraphs into model calls, in order. */
export function batchesOf<T extends { readonly paragraph: CheckParagraph }>(
  items: readonly T[],
): T[][] {
  const batches: T[][] = [];
  let size = 0;
  for (const item of items) {
    const length = item.paragraph.text.length;
    const last = batches.at(-1);
    if (last && last.length < BATCH_PARAGRAPHS && size + length <= BATCH_CHARACTERS) {
      last.push(item);
      size += length;
    } else {
      batches.push([item]);
      size = length;
    }
  }
  return batches;
}

/** The user message of one call. `ids` are all tracked values; those of the batch come first. */
export function checkMessage(
  batch: readonly CheckParagraph[],
  ids: readonly string[],
  lookup: (id: string) => RuleValue,
): string {
  const listed = [...new Set([...batch.flatMap((p) => p.ids), ...ids])];
  const values: string[] = [];
  for (const id of listed) {
    const value = lookup(id);
    if (value.kind !== 'value') continue;
    const raw = value.raw.trim();
    values.push(value.shown === raw ? `${id} = ${raw}` : `${id} = ${raw} (printed ${value.shown})`);
    if (values.length === MAX_VALUES) break;
  }
  const paragraphs = batch.map((paragraph, p) =>
    [
      `Paragraph ${p + 1}`,
      ...paragraph.sentences.flatMap((sentence, s) => [
        `[${p + 1}.${s + 1}] ${normalizeSentence(sentence.text)}`,
        ...sentence.rules.map((rule) => `rule: ${rule}`),
      ]),
    ].join('\n'),
  );
  return `Values:\n${values.join('\n')}\n\n${paragraphs.join('\n\n')}`;
}

/** The JSON Schema of the reply. */
export const CHECK_SCHEMA = JSON.stringify({
  type: 'object',
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          sentence: { type: 'string' },
          rule: { type: 'string' },
          claim: { type: 'string' },
        },
        required: ['sentence', 'rule', 'claim'],
      },
    },
  },
  required: ['findings'],
});

/** One entry of the model's reply. */
export interface CheckReplyFinding {
  readonly sentence: string;
  readonly rule: string;
  readonly claim: string;
}

/** What a paragraph's reading found, as `.acadus/text-check.json` stores it until a person decides. */
export interface StoredFinding {
  /** The sentence without comments and with single spaces. */
  readonly sentence: string;
  /** The rule in the stored form; empty for a claim that no rule can state. */
  readonly rule: string;
  /** What the sentence says, in the model's words. */
  readonly claim: string;
}

export interface FindingsOfReply {
  /** Per paragraph of the batch. */
  readonly findings: StoredFinding[][];
  /** Entries dropped because the rule cannot be read or tested, or names no sentence. */
  readonly unusable: number;
}

/** Keeps the entries of a reply that name a sentence and hold a rule that can be tested. The model's word counts for no verdict. */
export function findingsOf(
  reply: readonly CheckReplyFinding[],
  batch: readonly CheckParagraph[],
  lookup: (id: string) => RuleValue,
): FindingsOfReply {
  const findings: StoredFinding[][] = batch.map(() => []);
  let unusable = 0;
  for (const entry of reply) {
    const match = /^\[?(\d{1,4})\.(\d{1,4})\]?$/.exec(entry.sentence.trim());
    const p = match ? Number(match[1]) - 1 : -1;
    const sentence = match ? batch[p]?.sentences[Number(match[2]) - 1] : undefined;
    const target = findings[p];
    if (!sentence || !target) {
      unusable++;
      continue;
    }
    const text = normalizeSentence(sentence.text);
    const claim = entry.claim.replace(/\s+/g, ' ').trim();
    if (entry.rule.trim() === '') {
      if (claim === '') unusable++;
      else if (!target.some((f) => f.sentence === text && f.claim === claim)) {
        target.push({ sentence: text, rule: '', claim });
      }
      continue;
    }
    const rule = canonicalOf(entry.rule);
    if (rule === undefined || evaluateRule(parseRule(rule), lookup).result === 'cannot_check') {
      unusable++;
      continue;
    }
    const known =
      sentence.rules.includes(rule) || target.some((f) => f.sentence === text && f.rule === rule);
    if (!known) target.push({ sentence: text, rule, claim });
  }
  return { findings, unusable };
}

export interface RuleEdit {
  readonly start: number;
  readonly end: number;
  readonly newText: string;
}

export interface RuleInsertion {
  readonly edits: RuleEdit[];
  /** Per rule asked for: whether it has a place. A sentence that is not in the text any more has none. */
  readonly placed: boolean[];
}

const PREFIX = '% acadus:holds ';

/** The edit that puts comment lines above the sentence that starts at `start`. */
function insertionAt(text: string, start: number, rules: readonly string[]): RuleEdit {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const line = text.lastIndexOf('\n', start - 1) + 1;
  const indent = /^[ \t]*/.exec(text.slice(line, start))?.[0] ?? '';
  const comments = rules.map((rule) => `${indent}${PREFIX}${rule}${eol}`).join('');
  if (line + indent.length === start) return { start: line, end: line, newText: comments };
  // The sentence starts behind another one on its line. TeX reads the line break as the space it replaces, and
  // without a space a percent sign keeps the break from adding one.
  let space = start;
  while (space > line && /[ \t]/.test(text.charAt(space - 1))) space--;
  const glue = space === start ? '%' : '';
  return { start: space, end: start, newText: `${glue}${eol}${comments}${indent}` };
}

function apply(text: string, edit: RuleEdit): string {
  return text.slice(0, edit.start) + edit.newText + text.slice(edit.end);
}

/**
 * Where to write each rule: on its own line above the first sentence with that text. Each place is tried out: the
 * rule must be found again above the same sentence, and the text without comments must not change.
 */
export function insertRules(
  text: string,
  items: readonly { readonly sentence: string; readonly rule: string }[],
): RuleInsertion {
  const places = new Map<string, number>();
  const blank = /\n[ \t\r]*\n/;
  for (let start = 0; start < text.length;) {
    const match = blank.exec(text.slice(start));
    const end = match ? start + match.index : text.length;
    for (const sentence of sentencesIn(text, start, end)) {
      const key = normalizeSentence(sentence.text);
      if (!places.has(key)) places.set(key, sentence.start);
    }
    start = match ? end + match[0].length : text.length;
  }
  const before = normalizeSentence(text);
  const wanted = new Map<number, string[]>();
  const placed = items.map(({ sentence, rule }) => {
    const start = places.get(sentence);
    if (start === undefined) return false;
    const tried = apply(text, insertionAt(text, start, [rule]));
    const found = findRules(tried).some(
      (r) =>
        r.rule === rule &&
        !r.misplaced &&
        r.sentence !== undefined &&
        normalizeSentence(r.sentence.text) === sentence,
    );
    if (!found || normalizeSentence(tried) !== before) return false;
    const rules = wanted.get(start) ?? [];
    if (!rules.includes(rule)) rules.push(rule);
    wanted.set(start, rules);
    return true;
  });
  const edits = [...wanted]
    .sort(([a], [b]) => a - b)
    .map(([start, rules]) => insertionAt(text, start, rules));
  return { edits, placed };
}
