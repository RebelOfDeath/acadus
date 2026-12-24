/** Every block of the palette, in the order it lists them. */
import { BOXES, CONNECTORS, GROUPS } from './basics';
import { DATA } from './data';
import { IMAGES, SOFTWARE } from './examples';
import { MACHINE_LEARNING } from './ml';
import { STARTERS } from './starters';
import type { Block } from './types';

export const BLOCKS: readonly Block[] = [
  ...GROUPS,
  ...CONNECTORS,
  ...BOXES,
  ...DATA,
  ...MACHINE_LEARNING,
  ...SOFTWARE,
  ...IMAGES,
  ...STARTERS,
];
