/** What the host has to know about a deck, apart from the page. Pure text, no `vscode` import. */
import { stripComments } from '@acadus/core';
import { parseDeck } from '@acadus/slides';

const BEAMER = /\\documentclass\s*(?:\[[^\]]*\])?\s*\{\s*beamer\s*\}/;
const FRAME = /\\begin\s*\{frame\}/;

/** Whether `source` is a Beamer document, or a part of one that has slides. */
export function isDeck(source: string): boolean {
  if (!source.includes('beamer') && !source.includes('{frame}')) return false;
  const code = stripComments(source);
  return BEAMER.test(code) || (!code.includes('\\documentclass') && FRAME.test(code));
}

/** Where each slide starts, in order. */
export function slideStarts(source: string): number[] {
  return parseDeck(source).slides.map((slide) => slide.range.from);
}

/** The slide at `offset`, or the last one before it. */
export function slideAt(source: string, offset: number): number {
  return Math.max(0, slideStarts(source).filter((start) => start <= offset).length - 1);
}

const ESCAPED: Readonly<Record<string, string>> = {
  '\\': '\\textbackslash{}',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
};

/** Plain text as LaTeX. */
export const latexText = (text: string): string =>
  text.replace(/[\\~^{}$&#_%]/g, (c) => ESCAPED[c] ?? `\\${c}`);

const PART = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,63}$/u;

/** The place of a new deck, relative to the project with `/` and with `.tex`. Undefined for any other name. */
export function deckPath(written: string): string | undefined {
  const parts = written
    .trim()
    .replaceAll('\\', '/')
    .replace(/^\.\//, '')
    .replace(/\.tex$/i, '')
    .split('/')
    .map((part) => part.trim());
  return parts.every((part) => PART.test(part) && !part.endsWith('.'))
    ? `${parts.join('/')}.tex`
    : undefined;
}
