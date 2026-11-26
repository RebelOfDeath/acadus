import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

/** Absolute path of the repository root. */
export const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..', '..');

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'out', 'media', '.vscode-test', 'coverage']);

/** Every source file under `root`, skipping build output and dependencies. Paths use `/`. */
export async function listSourceFiles(root: string): Promise<string[]> {
  const found: string[] = [];
  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) await walk(full);
      } else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
        found.push(full.split(path.sep).join('/'));
      }
    }
  }
  await walk(root);
  return found.sort();
}

/** Files under `roots` whose text matches any of the patterns, relative to the repository root. */
export async function findOffenders(
  roots: readonly string[],
  patterns: readonly RegExp[],
  isExempt: (file: string) => boolean = () => false,
): Promise<string[]> {
  const offenders: string[] = [];
  for (const root of roots) {
    for (const file of await listSourceFiles(root)) {
      if (isExempt(file)) continue;
      const text = await readFile(file, 'utf8');
      if (patterns.some((pattern) => pattern.test(text))) {
        offenders.push(path.relative(repoRoot, file).split(path.sep).join('/'));
      }
    }
  }
  return offenders;
}
