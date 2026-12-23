import { STYLES, type StyleName } from './styles';
import type { Block, BlockCategory } from './types';

const NAMES = Object.keys(STYLES) as StyleName[];

/** Library needed when the statements or the styles they use match. */
const NEEDS: readonly (readonly [string, RegExp])[] = [
  ['arrows.meta', /Latex\[/],
  ['positioning', /\b(above|below|left|right)=[^,\]]*\bof\b/],
  ['calc', /\(\$\(/],
  ['shapes.geometric', /\b(trapezium|cylinder)\b/],
  ['shapes.arrows', /\bsingle arrow\b/],
  ['decorations.pathreplacing', /decoration=\{brace/],
];

/** Which block styles the statements name as an option of their own. */
function usedStyles(statements: string): StyleName[] {
  return NAMES.filter((name) => new RegExp(`[\\[,]\\s*${name}(?=\\s*[,\\]])`).test(statements));
}

/** A block from its statements: the styles and libraries follow from what they use. */
export function block(
  id: string,
  name: string,
  category: BlockCategory,
  keywords: string,
  source: string,
): Block {
  const statements = source.replace(/^\n/, '').trimEnd();
  const styles = Object.fromEntries(usedStyles(statements).map((style) => [style, STYLES[style]]));
  const text = `${statements}\n${Object.values(styles).join('\n')}`;
  return {
    id,
    name,
    category,
    keywords: keywords.split(','),
    libraries: NEEDS.filter(([, pattern]) => pattern.test(text)).map(([library]) => library),
    styles,
    statements,
  };
}

/** A starter figure, drawn for a column or text block of `widthCm`. */
export function starter(
  id: string,
  name: string,
  keywords: string,
  widthCm: number,
  source: string,
): Block {
  return { ...block(id, name, 'Starters', `starter,template,${keywords}`, source), widthCm };
}
