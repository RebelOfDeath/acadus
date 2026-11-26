import { readdirSync } from 'node:fs';
import path from 'node:path';
import { areaFiles, areas } from 'virtual:acadus-areas';
import { describe, expect, it } from 'vitest';
import { HANDLER_SOURCES } from '../../../src/commands/handlers';
import { FEATURE_ACTIVATORS } from '../../../src/shell/features';

describe('areas', () => {
  const folder = path.resolve(__dirname, '../../../src/areas');
  const files = readdirSync(folder)
    .filter((name) => name.endsWith('.ts') && !name.startsWith('_'))
    .sort();

  it('collects every file of src/areas in name order', () => {
    expect(areaFiles).toEqual(files);
    expect(areas).toHaveLength(files.length);
  });

  it('derives the feature activators and the handler sources from the areas', () => {
    expect(FEATURE_ACTIVATORS).toEqual(areas.flatMap((area) => area.features ?? []));
    expect(HANDLER_SOURCES).toEqual(areas.flatMap((area) => area.handlers ?? []));
    expect(FEATURE_ACTIVATORS.length).toBeGreaterThan(0);
    expect(HANDLER_SOURCES.length).toBeGreaterThan(0);
  });
});
