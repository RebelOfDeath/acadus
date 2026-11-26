import path from 'node:path';

/** Absolute path of the folder that holds the fixture projects. */
export const fixturesRoot = path.join(import.meta.dirname, '..', 'fixtures');

/** Absolute path of one fixture folder, for example `fixturePath('tiny-project')`. */
export function fixturePath(...segments: string[]): string {
  return path.join(fixturesRoot, ...segments);
}
