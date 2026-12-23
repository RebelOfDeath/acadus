import type { WorldPoint } from '@acadus/tikz-engine';
import type { Editor } from '../editor';
import { missingLibraries, renameClashingStyles } from '../model/source';
import { BLOCKS } from './library';

export { BLOCKS };
export { STYLES } from './styles';
export type { Block, BlockCategory } from './types';

/** Editors that can edit the preamble offer this besides the `Editor` interface. */
type LibraryLoader = Editor & { addLibraries?: (libraries: string[]) => Promise<void> };

/**
 * Insert a block of the library as one undo step, then load the TikZ libraries the document lacks for it. Resolves to
 * false when there is no such block or the insert was refused.
 */
export async function insertBlock(editor: Editor, id: string, at?: WorldPoint): Promise<boolean> {
  const block = BLOCKS.find((candidate) => candidate.id === id);
  if (!block) {
    editor.notify('There is no block with that name.');
    return false;
  }
  const { libraries } = block;
  const before = editor.state.open;
  const known = `${before?.context ?? ''}\n${editor.state.snapshot?.source ?? before?.source ?? ''}`;
  const { statements, styles } = renameClashingStyles(block.statements, block.styles, known);
  const inserted = await editor.insert(
    { statements, styles },
    `Insert ${block.name.toLowerCase()}`,
    at,
  );
  const loader = editor as LibraryLoader;
  const open = editor.state.open;
  if (inserted && open && loader.addLibraries) {
    const text = `${open.context}\n${editor.state.snapshot?.source ?? open.source}`;
    const missing = missingLibraries(libraries, text);
    if (missing.length > 0) await loader.addLibraries([...missing]);
  }
  return inserted;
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
