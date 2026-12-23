import { documentStart, stripComments } from '@acadus/core';

/** A name `\usetikzlibrary` can take. Anything else from a page is refused. */
export const LIBRARY_NAME = /^[A-Za-z][A-Za-z0-9._-]*$/;

export interface Insertion {
  readonly offset: number;
  readonly text: string;
}

/** The libraries of `names` that `preamble` does not load yet. */
export function missingLibraries(preamble: string, names: readonly string[]): string[] {
  const loaded = new Set(
    [...stripComments(preamble).matchAll(/\\usetikzlibrary\s*\{([^}]*)\}/g)].flatMap((m) =>
      (m[1] as string).split(',').map((n) => n.trim()),
    ),
  );
  return [...new Set(names)].filter((name) => !loaded.has(name));
}

/**
 * Where `line` goes in a document: before `\begin{document}`, else (a file without a preamble of its own)
 * before the first picture, else at the start.
 */
export function preambleInsertion(source: string, line: string): Insertion {
  let at = documentStart(source);
  if (at < 0) at = Math.max(0, source.indexOf('\\begin{tikzpicture}'));
  const start = source.lastIndexOf('\n', at - 1) + 1;
  const offset = at === 0 ? 0 : start;
  return { offset, text: `${line}\n` };
}

export function loadsTikz(preamble: string): boolean {
  return /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{[^}]*\b(tikz|pgfplots)\b|\\documentclass\s*\[[^\]]*\btikz\b[^\]]*\]\s*\{standalone\}/.test(
    stripComments(preamble),
  );
}
