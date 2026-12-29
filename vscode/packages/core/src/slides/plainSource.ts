import type { MarkedSource } from '@acadus/slides';
import { documentStart } from '../tikz/tex';

/**
 * The deck as it is, without marks, in the two parts that a compile takes. `preamble` is that of the file that
 * inputs this one, for a document without its own.
 */
export function plainSource(source: string, preamble = ''): MarkedSource {
  const start = documentStart(source);
  if (start < 0) {
    return { preamble, body: `\\begin{document}${source.trimEnd()}\n\\end{document}\n` };
  }
  // Comment lines stand for the preamble, so that TeX names the lines of the document.
  const before = source.slice(0, start).split('\n').length - 1;
  return { preamble: source.slice(0, start), body: '%\n'.repeat(before) + source.slice(start) };
}
