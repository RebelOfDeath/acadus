import type { WorldPoint } from '@acadus/tikz-engine';
import type { Editor } from '../editor';
import { BLOCKS } from './library';

export { BLOCKS };
export { STYLES } from './styles';
export type { Block, BlockCategory } from './types';

/** Insert a block of the library as one undo step. Resolves to false when there is no such block or it was refused. */
export function insertBlock(editor: Editor, id: string, at?: WorldPoint): Promise<boolean> {
  const block = BLOCKS.find((candidate) => candidate.id === id);
  if (!block) {
    editor.notify('There is no block with that name.');
    return Promise.resolve(false);
  }
  const snippet = {
    statements: block.statements,
    styles: block.styles,
    // The TikZ libraries the picture needs for this block, for the editor to add to the preamble.
    libraries: block.libraries,
  };
  return editor.insert(snippet, `Insert ${block.name.toLowerCase()}`, at);
}

/** The blocks whose name or keywords hold every word of `query`, in library order. */
export function searchBlocks(query: string): typeof BLOCKS {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return BLOCKS;
  return BLOCKS.filter((block) => {
    const haystack = `${block.name} ${block.category} ${block.keywords.join(' ')}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}
