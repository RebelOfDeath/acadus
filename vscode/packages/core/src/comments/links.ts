import { isSafeRelativePath } from './format';

/**
 * The links in the text of a comment: `@run:<id>`, `@value:<id>`, `@figure:<id>`, `@paper:<id>`,
 * `@commit:<hash>`, `@file:<path>` (with `:<line>`, and in quotes when the path has spaces) and web
 * addresses. Kotlin: `engine/comments/CommentLinks.kt`.
 */
export type LinkKind = 'run' | 'value' | 'figure' | 'paper' | 'commit' | 'file' | 'web';

export interface CommentLink {
  /** Where the link stands in the text. */
  readonly start: number;
  readonly end: number;
  readonly kind: LinkKind;
  /** The id, hash, path or address. */
  readonly target: string;
  /** 1-based, for a file. */
  readonly line: number | null;
}

const LINK =
  /(?<![A-Za-z0-9_@./-])@(run|value|figure|paper|commit|file):("[^"\r\n]*"(?::[0-9]+)?|[^ \t\r\n"<>]+)|(?<![A-Za-z0-9])https?:\/\/[^ \t\r\n<>"]+/g;
const NAME = /^[A-Za-z0-9][A-Za-z0-9_.:+-]*$/;
const COMMIT = /^[0-9a-fA-F]{7,64}$/;

/** `word` without the punctuation that ends a sentence or closes a bracket around it. */
function trimEnd(word: string): string {
  let end = word.length;
  const open: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  while (end > 0) {
    const char = word.charAt(end - 1);
    const opening = open[char];
    if (".,;:!?'".includes(char)) end--;
    else if (opening !== undefined) {
      const part = word.slice(0, end);
      if (part.split(opening).length >= part.split(char).length) break;
      end--;
    } else break;
  }
  return word.slice(0, end);
}

export function findLinks(text: string): CommentLink[] {
  const links: CommentLink[] = [];
  for (const match of text.matchAll(LINK)) {
    const start = match.index;
    const kind = (match[1] ?? 'web') as LinkKind;
    const raw = match[2] ?? match[0];
    const quoted = raw.startsWith('"');
    const trimmed = quoted ? raw : trimEnd(raw);
    const end = start + match[0].length - (raw.length - trimmed.length);
    let target = trimmed;
    let line: number | null = null;
    if (kind === 'file') {
      const parts = quoted
        ? /^"(.*)"(?::([0-9]+))?$/.exec(trimmed)
        : /^(.*?)(?::([0-9]+))?$/.exec(trimmed);
      target = parts?.[1] ?? '';
      line = parts?.[2] === undefined ? null : Math.min(Number(parts[2]), 1e9);
      if (!isSafeRelativePath(target)) continue;
    } else if (kind === 'web') {
      if (!/^https?:\/\/[^/]/.test(target)) continue;
    } else if (!(kind === 'commit' ? COMMIT : NAME).test(target)) continue;
    links.push({ start, end, kind, target, line });
  }
  return links;
}
