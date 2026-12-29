/** What `\today` prints, where that is certain. */

import { stripComments } from '../tex';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** Languages in which `\today` has the form of LaTeX itself. British English, for example, has another. */
const AMERICAN = new Set(['english', 'american', 'usenglish']);

const list = (text = ''): string[] =>
  text
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');

/**
 * The date as English LaTeX writes it, in the time zone of the machine, which is the one TeX uses. `undefined` when
 * the preamble loads another language or a package that changes the form.
 */
export function todayText(preamble: string, created: Date): string | undefined {
  const text = stripComments(preamble);
  if (/\\(?:def|gdef|edef|let)\s*\\today(?![a-zA-Z])/.test(text)) return undefined;
  const languages: string[] = [];
  for (const [, options, names] of text.matchAll(
    /\\(?:usepackage|RequirePackage)\s*(?:\[([^\]]*)\])?\s*\{([^{}]*)\}/g,
  )) {
    for (const name of list(names)) {
      if (/^(?:datetime2?|isodate|advdate|[a-z]*german|ctex|xeCJK)$/.test(name)) return undefined;
      if (name !== 'babel') continue;
      const own = list(options).map((option) => option.replace(/^main\s*=\s*/, ''));
      // Without a language of its own babel takes those of the document class.
      const shared = list(/\\documentclass\s*\[([^\]]*)\]/.exec(text)?.[1]).filter((option) =>
        AMERICAN.has(option.toLowerCase()),
      );
      const found = own.filter((option) => !option.includes('='));
      languages.push(...(found.length > 0 ? found : shared.length > 0 ? shared : ['unknown']));
    }
  }
  for (const [, , name = ''] of text.matchAll(
    /\\(setdefaultlanguage|setmainlanguage|babelprovide)\s*(?:\[[^\]]*\])?\s*\{([^{}]*)\}/g,
  )) {
    languages.push(name.trim());
  }
  const variant = /\\set(?:default|main)language\s*\[([^\]]*)\]/.exec(text)?.[1];
  if (variant !== undefined && !/^\s*(variant\s*=\s*(american|us|usmax))?\s*$/.test(variant)) {
    return undefined;
  }
  if (languages.some((language) => !AMERICAN.has(language.toLowerCase()))) return undefined;
  return `${MONTHS[created.getMonth()] ?? ''} ${created.getDate()}, ${created.getFullYear()}`;
}
