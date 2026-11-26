import { areas } from 'virtual:acadus-areas';
import type { FeatureActivator } from './AcadusShell';

/**
 * The feature activators of every area (`src/areas/*.ts`, see `areas.ts`), in the order of the area files.
 * Each runs once the shell is up. Adding a feature is adding or editing an area file; this list is derived.
 */
export const FEATURE_ACTIVATORS: readonly FeatureActivator[] = areas.flatMap(
  (area) => area.features ?? [],
);
