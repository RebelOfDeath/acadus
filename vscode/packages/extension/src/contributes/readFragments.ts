import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Fragment } from './fragments';

/**
 * Read `contributions/*.json` of the extension, in name order. Used by the generator script and by the test
 * that checks package.json; kept apart from `fragments.ts` so that module stays free of file access.
 */
export async function readFragments(extensionDir: string): Promise<Fragment[]> {
  const dir = path.join(extensionDir, 'contributions');
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const fragments: Fragment[] = [];
  for (const name of names.filter((n) => n.endsWith('.json')).sort()) {
    const text = await readFile(path.join(dir, name), 'utf8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error(`contributions/${name} is not valid JSON: ${(error as Error).message}`, {
        cause: error,
      });
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error(`contributions/${name} must be an object with the shape of "contributes".`);
    }
    fragments.push({
      area: name.slice(0, -'.json'.length),
      contributes: parsed as Record<string, unknown>,
    });
  }
  return fragments;
}
