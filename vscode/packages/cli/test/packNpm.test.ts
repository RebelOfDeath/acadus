import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import {
  missingFiles,
  PUBLISHED_NAME,
  publishedManifest,
  REQUIRED_FILES,
} from '../scripts/pack-npm.mjs';

const manifest = JSON.parse(
  readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'),
) as Record<string, unknown>;

describe('the package published to npm', () => {
  it('is named @acadus-io/cli, keeps the bin, files and version, and drops what only the workspace needs', () => {
    const published = publishedManifest(manifest);
    expect(PUBLISHED_NAME).toBe('@acadus-io/cli');
    expect(published['name']).toBe('@acadus-io/cli');
    expect(published['bin']).toEqual({ acadus: 'dist/acadus.cjs' });
    expect(published['files']).toEqual(manifest['files']);
    expect(published['version']).toBe(manifest['version']);
    expect(published).not.toHaveProperty('scripts');
    expect(published).not.toHaveProperty('devDependencies');
    expect(published).not.toHaveProperty('dependencies');
  });

  it('is refused without the diagram engine or its licence notices', () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'acadus-pack-test-'));
    try {
      expect(missingFiles(folder)).toContain('dist/tikz-engine/notices/README.md');
      for (const file of REQUIRED_FILES) {
        mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
        writeFileSync(path.join(folder, file), '');
      }
      expect(missingFiles(folder)).toEqual([]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
