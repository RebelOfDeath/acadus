import type { WorldPoint } from '@acadus/tikz-engine';
import type { Editor } from '../editor';

/** Placeholder until the block library is written. */
export function insertBlock(_editor: Editor, _id: string, _at?: WorldPoint): Promise<boolean> {
  return Promise.resolve(false);
}
