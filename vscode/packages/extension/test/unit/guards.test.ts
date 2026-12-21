import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..', '..');
const SOURCE = /\.(ts|tsx|mts|js|mjs|cjs)$/;
const SKIPPED = new Set(['node_modules', 'dist', 'out', 'media', '.vscode-test', 'coverage']);

async function sources(dir: string): Promise<string[]> {
  const found: string[] = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED.has(entry.name)) found.push(...(await sources(full)));
    } else if (SOURCE.test(entry.name)) {
      found.push(full);
    }
  }
  return found;
}

async function offenders(roots: string[], pattern: RegExp, exempt: (file: string) => boolean) {
  const out: string[] = [];
  for (const root of roots) {
    for (const file of await sources(path.join(repoRoot, root))) {
      const relative = path.relative(repoRoot, file).split(path.sep).join('/');
      if (exempt(relative)) continue;
      if (pattern.test(await readFile(file, 'utf8'))) out.push(relative);
    }
  }
  return out;
}

describe('IDE settings stay isolated (SET-01, DSK-47, DSK-56, decision D1)', () => {
  it('has no source that mentions .idea or the IDE options folder, except the PyCharm import (decision L2)', async () => {
    const found = await offenders(
      ['packages/core/src', 'packages/extension/src', 'packages/webview-ui/src'],
      /['"`]\.idea['"`/]|\.idea\/acadus|options\/acadus/,
      (file) =>
        file.startsWith('packages/extension/src/import/') ||
        // A comment that says settings are never read from there.
        file === 'packages/core/src/contracts/settings.ts' ||
        // Lists of folders that the file listener and the implementation plan service skip.
        file === 'packages/extension/src/platform/watchers/ignore.ts' ||
        file === 'packages/core/src/implementation/planService.ts',
    );
    expect(found).toEqual([]);
  });

  it('reads the .idea files only in the import module, and writes them nowhere', async () => {
    const writes = await offenders(
      ['packages/extension/src'],
      /(writeFile|writeFileAtomic|rename|remove|copy|mkdir)\([^)]*\.idea/s,
      () => false,
    );
    expect(writes).toEqual([]);
  });
});

describe("the runner setting changes only on the user's explicit choice (XC-10)", () => {
  it('is written by the Use the Built-in Runner command and by nothing else in the extension', async () => {
    const found = await offenders(
      ['packages/extension/src', 'packages/core/src'],
      /update\(\s*['"]acadus\.runner\.kind['"]/,
      (file) => file === 'packages/extension/src/commands/handlers/shellHandlers.ts',
    );
    expect(found).toEqual([]);
  });
});

describe('no synchronous file system or process calls in the extension (XC-68)', () => {
  it('has none in packages/extension/src', async () => {
    const found = await offenders(
      ['packages/extension/src'],
      /\b(readFileSync|writeFileSync|statSync|lstatSync|existsSync|readdirSync|mkdirSync|rmSync|execSync|spawnSync|execFileSync)\b/,
      () => false,
    );
    expect(found).toEqual([]);
  });
});

describe('prose in user-facing text (writing rules)', () => {
  it('has no em or en dashes in the notification, help and shell text', async () => {
    const found = await offenders(
      [
        'packages/extension/src/notifications',
        'packages/extension/src/help',
        'packages/extension/src/commands',
        'packages/extension/src/contributes',
        'packages/extension/src/import',
        'packages/extension/src/platform',
      ],
      /[\u2013\u2014]/,
      () => false,
    );
    expect(found).toEqual([]);
  });
});
