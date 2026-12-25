import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACADUS_CLAUDE_MD_SNIPPET,
  ACADUS_CONF_TEMPLATE,
  ACADUS_SKILL_MD,
  ACADUS_SKILLS,
  EXAMPLE_PRODUCER_SCRIPT,
  GITIGNORE_BLOCK,
  MANIFEST_SKELETON,
  PAPER_TEMPLATES,
} from '../../src';
import { sha256Hex } from '../../src/node';
import { sourceResourcesRoot } from '../../src/testing';
import hashes from './kotlinHashes.json';

// SUP-31, DSK-42: the bundled templates and skills are the git-tracked files of the plugin, unchanged. The
// hashes were computed from `git ls-files` of the PyCharm plugin's resources (see kotlinHashes.json); the texts that the Kotlin
// scaffolder carries in its source were extracted from ProjectScaffolder.kt the same way.

async function walk(dir: string, base = dir): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await walk(full, base)));
    else found.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return found.sort();
}

describe('bundled resources', () => {
  const root = sourceResourcesRoot();

  it('every bundled template and skill file equals the plugin file byte for byte', async () => {
    for (const [rel, hash] of Object.entries(hashes.files)) {
      expect(sha256Hex(await readFile(path.join(root, rel))), rel).toBe(hash);
    }
  });

  it('there are no other files under templates/ and skills/ (no untracked build leftovers)', async () => {
    const present = [
      ...(await walk(path.join(root, 'templates'), root)),
      ...(await walk(path.join(root, 'skills'), root)),
    ].sort();
    // The skills that are copies of the Claude Code plugin's: scripts/sync-registry-skills.py compares their content.
    const listed = JSON.parse(
      await readFile(path.join(root, 'skills/files.json'), 'utf8'),
    ) as Record<string, string[]>;
    const copied = Object.entries(listed).flatMap(([id, files]) =>
      files.map((file) => `skills/${id}/${file}`),
    );
    expect(present).toEqual(
      [...new Set([...Object.keys(hashes.files), 'skills/files.json', ...copied])].sort(),
    );
    for (const leftover of [
      'main.aux',
      'main.log',
      'main.pdf',
      'main.out',
      'main.fls',
      'main.fdb_latexmk',
      'main.synctex.gz',
      'comment.cut',
      'acadus.sty',
      'acadus-values.sty',
    ]) {
      expect(present, leftover).not.toContain(`templates/acm/${leftover}`);
    }
  });

  it('holds the six venue folders and the registry skills', async () => {
    expect((await readdir(path.join(root, 'templates'))).sort()).toEqual([
      'aaai',
      'acm',
      'iclr',
      'icml',
      'ieee',
      'neurips',
    ]);
    expect((await readdir(path.join(root, 'skills'))).sort()).toEqual(
      ['files.json', ...ACADUS_SKILLS.map((skill) => skill.id)].sort(),
    );
    expect((await readdir(path.join(root, 'skills/latex-advice'))).sort()).toEqual([
      'NOTICE.md',
      'SKILL.md',
    ]);
  });

  it('every template lists files that exist, and every template folder has the files that are never copied', async () => {
    for (const template of PAPER_TEMPLATES) {
      if (template.id === 'plain') continue;
      const files = await readdir(path.join(root, 'templates', template.id));
      for (const file of template.manuscriptFiles)
        expect(files, `${template.id}/${file}`).toContain(file);
      for (const file of ['SKILL.md', 'claude-md-snippet.md', 'guidelines.md', 'NOTICE.md']) {
        expect(files, `${template.id}/${file}`).toContain(file);
      }
    }
    expect((await readdir(path.join(root, 'templates/acm/source'))).sort()).toEqual([
      'acmart.dtx',
      'acmart.ins',
    ]);
  });

  it('the texts of the Kotlin scaffolder are byte for byte what its source holds', () => {
    const texts = {
      skill: ACADUS_SKILL_MD,
      snippet: ACADUS_CLAUDE_MD_SNIPPET,
      manifest: MANIFEST_SKELETON,
      conf: ACADUS_CONF_TEMPLATE,
      example: EXAMPLE_PRODUCER_SCRIPT,
      gitignore: GITIGNORE_BLOCK,
    };
    for (const [name, text] of Object.entries(texts)) {
      expect(sha256Hex(text), name).toBe((hashes.texts as Record<string, string>)[name]);
    }
  });

  it('the plugin commit the hashes come from is recorded', () => {
    expect(hashes.source).toContain('d4e8d2c');
  });
});
