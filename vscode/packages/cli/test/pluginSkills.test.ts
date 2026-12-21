import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { servedSpecs } from '../src/mcp/tools';

/** The Claude Code and Codex plugins whose skills, commands and pane name the tools of `acadus mcp`. */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const FOLDERS = [
  'claude/acadus',
  'claude/overleaf',
  'claude/acadus-pane/hooks',
  'codex/acadus',
  'codex/overleaf',
];

async function textFiles(dir: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await textFiles(full)));
    else if (/\.(md|tsx)$/.test(entry.name)) files.push(full);
  }
  return files;
}

describe('the Claude Code and Codex plugins', () => {
  it('name only tools that acadus mcp serves', async () => {
    const served = new Set(servedSpecs().map((s) => s.name));
    const files = (await Promise.all(FOLDERS.map((f) => textFiles(path.join(ROOT, f))))).flat();
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      const text = await readFile(file, 'utf8');
      for (const [name] of text.matchAll(/\bacadus_[a-z_]+[a-z]\b/g)) {
        expect(served.has(name), `${path.relative(ROOT, file)} names ${name}`).toBe(true);
      }
    }
  });
});
