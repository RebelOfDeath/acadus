import { type CheckedRule, checkRules, type RuleContext } from './checkRules';
import { evaluateRule, type RuleValue } from './evaluateRule';
import { parseRule, RuleSyntaxError } from './parseRule';
import { normalizeSentence, type TextSpan } from './sentences';

/**
 * The parts of suggested wording that read no file and call no model: which sentences to correct, what the model is
 * told, and whether its answer can be shown to the person. Kotlin: `engine/rules/Wording.kt`.
 */

/** Sentences in one model call. */
export const WORDING_BATCH = 15;
/** At most this many values are listed in a call: those of the sentences, then the others. */
const MAX_VALUES = 300;

/** A sentence that a broken rule stands above. */
export interface SentenceToReword {
  /** From the first rule of the sentence to the end of the sentence. A rewrite replaces all of it. */
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly sentence: TextSpan;
  /** The paragraph around the sentence, without comments. */
  readonly paragraph: string;
  /** Every readable rule of the sentence, in order. */
  readonly rules: readonly CheckedRule[];
}

const VALUE_MACRO = /\\acadusvalue\s*\{([A-Za-z0-9_]+)\}/g;
const PREFIX = '% acadus:holds ';

function paragraphAround(text: string, at: number): string {
  const blank = /\n[ \t\r]*\n/g;
  let start = 0;
  for (let match = blank.exec(text); match; match = blank.exec(text)) {
    if (match.index >= at) return normalizeSentence(text.slice(start, match.index));
    start = match.index + match[0].length;
    blank.lastIndex = match.index + match[0].length - 1;
  }
  return normalizeSentence(text.slice(start));
}

/** The sentences of `text` with a broken rule that `wanted` picks, in order. `checked` are the text's rules. */
export function sentencesToReword(
  text: string,
  checked: readonly CheckedRule[],
  wanted: (rule: CheckedRule) => boolean = () => true,
): SentenceToReword[] {
  const starts = new Set(
    checked
      .filter((rule) => rule.state === 'broken' && wanted(rule))
      .map((rule) => rule.comment.sentence?.start),
  );
  const items: SentenceToReword[] = [];
  for (const at of starts) {
    const above = checked.filter(
      (rule) => rule.comment.sentence?.start === at && !rule.comment.misplaced,
    );
    const first = above[0];
    const sentence = first?.comment.sentence;
    if (!first || !sentence) continue;
    const start = first.comment.commentStart;
    items.push({
      start,
      end: sentence.end,
      text: text.slice(start, sentence.end),
      sentence,
      paragraph: paragraphAround(text, sentence.start),
      rules: above.filter((rule) => rule.canonical !== undefined),
    });
  }
  return items;
}

function valueIdsIn(text: string): string[] {
  return [...text.matchAll(VALUE_MACRO)].map((match) => match[1] as string);
}

/** The user message of one call. */
export function wordingMessage(
  items: readonly SentenceToReword[],
  ids: readonly string[],
  lookup: (id: string) => RuleValue,
): string {
  const used = items.flatMap((item) => [
    ...valueIdsIn(item.paragraph),
    ...item.rules.flatMap((rule) => rule.ids),
  ]);
  const values: string[] = [];
  for (const id of new Set([...used, ...ids])) {
    const value = lookup(id);
    if (value.kind !== 'value') continue;
    const raw = value.raw.trim();
    values.push(value.shown === raw ? `${id} = ${raw}` : `${id} = ${raw} (printed ${value.shown})`);
    if (values.length === MAX_VALUES) break;
  }
  const sentences = items.map((item, i) =>
    [
      `Sentence ${i + 1}`,
      item.sentence.text.replaceAll('\r\n', '\n'),
      ...item.rules.flatMap((rule) =>
        rule.state === 'broken'
          ? [`false now: ${rule.canonical}`]
          : rule.state === 'cannot_check'
            ? []
            : [`still true: ${rule.canonical}`],
      ),
      `Paragraph: ${item.paragraph}`,
    ].join('\n'),
  );
  return `Values:\n${values.join('\n')}\n\n${sentences.join('\n\n')}`;
}

/** The JSON Schema of the reply. */
export const WORDING_SCHEMA = JSON.stringify({
  type: 'object',
  properties: {
    rewrites: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          sentence: { type: 'integer' },
          text: { type: 'string' },
          rules: { type: 'array', items: { type: 'string' } },
        },
        required: ['sentence', 'text', 'rules'],
      },
    },
  },
  required: ['rewrites'],
});

/** One entry of the model's reply. */
export interface WordingReply {
  readonly sentence: number;
  readonly text: string;
  readonly rules: readonly string[];
}

/** The new text for the whole of {@link SentenceToReword.text}, or why the answer cannot be used. */
export type Reworded = { readonly text: string } | { readonly reason: string };

export const wordingReasons = {
  comment: 'The sentence has a comment inside, so it is left to you.',
  none: 'The model proposed no wording.',
  same: 'The model left the sentence as it is.',
  value: (id: string): string => `The proposal uses the unknown value ${id}.`,
  number: (number: string): string => `The proposal types the number ${number} into the text.`,
  command: (command: string): string => `The proposal adds the command ${command}.`,
  reference: 'The proposal changes a citation or a reference.',
  shape: 'The proposal is not one LaTeX sentence.',
  rule: (rule: string): string => `The proposal states a rule that cannot be tested: ${rule}.`,
  untrue: (rule: string): string => `The proposal states a claim that does not hold: ${rule}.`,
} as const;

/** `\command` names, without the value macro. */
function commandsIn(text: string): string[] {
  return [...text.matchAll(/\\(?:[A-Za-z@]+\*?|[^A-Za-z@\s])/g)]
    .map((match) => match[0])
    .filter((command) => command !== '\\acadusvalue');
}

/** Citations, references, labels and links with their arguments, sorted. */
function referencesIn(text: string): string {
  const found = text.matchAll(
    /\\(?:[A-Za-z]*cite[A-Za-z]*|[A-Za-z]*ref|label|url|href)\*?(?:\s*\[[^\]]*\])*\s*\{[^{}]*\}/gi,
  );
  return [...found]
    .map((match) => match[0].replace(/\s+/g, ''))
    .sort()
    .join('\n');
}

/** Numbers a reader sees, so not those in the ids of values, citations and other arguments of commands. */
function numbersIn(text: string): string[] {
  const visible = text
    .replace(VALUE_MACRO, ' ')
    .replace(
      /\\(?:[A-Za-z]*cite[A-Za-z]*|[A-Za-z]*ref|label|url|href)\*?(?:\s*\[[^\]]*\])*\s*\{[^{}]*\}/gi,
      ' ',
    );
  return [...visible.matchAll(/\d+(?:[.,]\d+)*/g)].map((match) => match[0]);
}

function balanced(text: string): boolean {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i);
    if (char === '\\') i++;
    else if (char === '{') depth++;
    else if (char === '}' && --depth < 0) return false;
  }
  return depth === 0;
}

function hasComment(text: string): boolean {
  return /(?:^|[^\\])(?:\\\\)*%/.test(text);
}

/** Test one answer. Only what the program can vouch for reaches the person: the values make every rule in it true. */
export function rewordingOf(
  item: SentenceToReword,
  reply: WordingReply | undefined,
  context: RuleContext,
): Reworded {
  if (hasComment(item.sentence.text)) return { reason: wordingReasons.comment };
  if (!reply) return { reason: wordingReasons.none };
  const before = item.sentence.text;
  const eol = item.text.includes('\r\n') ? '\r\n' : '\n';
  const after = reply.text.trim().replaceAll('\r\n', '\n');
  if (after === '') return { reason: wordingReasons.none };
  if (normalizeSentence(after) === normalizeSentence(before))
    return { reason: wordingReasons.same };
  const ends = (text: string): boolean => /[.!?][})\]'"]*$/.test(text);
  if (
    /\n[ \t]*\n/.test(after) ||
    hasComment(after) ||
    !balanced(after) ||
    (ends(before) && !ends(after))
  ) {
    return { reason: wordingReasons.shape };
  }
  const unknown = valueIdsIn(after).find((id) => context.lookup(id).kind !== 'value');
  if (unknown !== undefined) return { reason: wordingReasons.value(unknown) };
  const had = new Set(commandsIn(before));
  const added = commandsIn(after).find((command) => !had.has(command));
  if (added !== undefined) return { reason: wordingReasons.command(added) };
  if (referencesIn(before) !== referencesIn(after)) return { reason: wordingReasons.reference };
  const numbers = new Set(numbersIn(before));
  const typed = numbersIn(after).find((number) => !numbers.has(number));
  if (typed !== undefined) return { reason: wordingReasons.number(typed) };

  const kept = item.rules
    .filter((rule) => rule.state !== 'broken')
    .map((rule) => rule.canonical as string);
  const stated: string[] = [];
  for (const rule of reply.rules) {
    try {
      const parsed = parseRule(rule);
      const { result } = evaluateRule(parsed, context.lookup);
      if (result === 'cannot_check') return { reason: wordingReasons.rule(parsed.canonical) };
      if (result === 'broken') return { reason: wordingReasons.untrue(parsed.canonical) };
      if (!kept.includes(parsed.canonical) && !stated.includes(parsed.canonical)) {
        stated.push(parsed.canonical);
      }
    } catch (error) {
      if (!(error instanceof RuleSyntaxError)) throw error;
      return { reason: wordingReasons.rule(rule.trim()) };
    }
  }

  // The broken rules give way to the new ones, and everything else above the sentence stays.
  const above = item.text.slice(0, item.sentence.start - item.start);
  const broken = new Set(
    item.rules
      .filter((rule) => rule.state === 'broken')
      .map((rule) => rule.comment.commentStart - item.start),
  );
  const indent = /[ \t]*$/.exec(above)?.[0] ?? '';
  const lines: string[] = [];
  let at = 0;
  for (const line of above
    .slice(0, above.length - indent.length)
    .split('\n')
    .slice(0, -1)) {
    const comment = at + (/^[ \t]*/.exec(line)?.[0].length ?? 0);
    if (!broken.has(comment)) lines.push(line.replace(/\r$/, ''));
    at += line.length + 1;
  }
  lines.push(...stated.map((rule) => `${indent}${PREFIX}${rule}`));
  // The text before the first rule on its line is not part of the item, so the first line starts without it.
  if (lines[0] !== undefined) lines[0] = lines[0].replace(/^[ \t]+/, '');
  const body = after.replaceAll('\n', eol);
  const text = lines.length === 0 ? body : `${lines.join(eol)}${eol}${indent}${body}`;

  // Read it back: every rule stands above the one sentence.
  const back = checkRules(text, context);
  const fits = back.every(
    (rule) => rule.state !== 'broken' && rule.comment.sentence?.end === text.length,
  );
  if (!fits || (lines.length === 0 && !oneSentence(body, context))) {
    return { reason: wordingReasons.shape };
  }
  return { text };
}

function oneSentence(body: string, context: RuleContext): boolean {
  const probe = `${PREFIX}1 < 2 + x\n${body}`;
  return checkRules(probe, context)[0]?.comment.sentence?.end === probe.length;
}
