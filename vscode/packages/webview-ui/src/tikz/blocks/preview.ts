import type { Block } from './types';

/** A whole picture that holds only this block, as the palette draws it and the tests compile it. */
export function blockPicture(block: Block): string {
  const styles = Object.entries(block.styles).map(([name, value]) => `  ${name}/.style={${value}}`);
  const options = styles.length === 0 ? '' : `[\n${styles.join(',\n')}\n]`;
  return `\\begin{tikzpicture}${options}\n${block.statements}\n\\end{tikzpicture}\n`;
}

/** The preamble lines that load these libraries. */
export function libraryLines(libraries: Iterable<string>): string {
  const names = [...new Set(libraries)];
  return names.length === 0 ? '' : `\\usetikzlibrary{${names.join(', ')}}\n`;
}
