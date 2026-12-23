import type { WorldPoint } from '@acadus/tikz-engine';
import type { Editor } from '../editor';
import { missingLibraries, renameClashingStyles, styleDefinition } from '../model/source';
import { BLOCKS } from './library';
import { paletteOf } from './palettes';
import { STYLES, stylesFor } from './styles';

export { BLOCKS };
export { keptStyles, paletteOf, recolored } from './palettes';
export { PALETTES, STYLES, stylesFor, type Palette } from './styles';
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
  // A picture that was given another palette gets the block in that palette.
  const colored: Record<string, string> = stylesFor(paletteOf(blockDefinitions(known)));
  const wanted = Object.fromEntries(
    Object.keys(block.styles).map((name) => [name, colored[name]!]),
  );
  const { statements, styles } = renameClashingStyles(block.statements, wanted, known);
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

/** The block styles a document defines, as it defines them. */
function blockDefinitions(text: string): Map<string, string> {
  return new Map(
    Object.keys(STYLES).flatMap((name) => {
      const definition = styleDefinition(text, name);
      return definition === undefined ? [] : [[name, definition] as const];
    }),
  );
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
