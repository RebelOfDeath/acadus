import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MAX_CLI_BYTES,
  missingFiles,
  peerRange,
  PUBLISHED_NAME,
  publishedManifest,
  TIKZ_NAME,
  TIKZ_REQUIRED_FILES,
  tikzManifest,
} from '../scripts/pack-npm.mjs';

const manifest = JSON.parse(
  readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'),
) as Record<string, unknown>;

describe('the packages published to npm', () => {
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
    expect(MAX_CLI_BYTES).toBeLessThanOrEqual(1.5 * 1024 * 1024);
  });

  it('names the diagram engine as an optional peer, so npm never installs it unasked', () => {
    const published = publishedManifest({ ...manifest, version: '3.4.5' });
    expect(published['peerDependencies']).toEqual({ [TIKZ_NAME]: '~3.4.0' });
    expect(published['peerDependenciesMeta']).toEqual({ [TIKZ_NAME]: { optional: true } });
    expect(peerRange('3.4.0-rc.1')).toBe('3.4.0-rc.1');
  });

  it('gives the engine package the same version, its notices as licence and nothing to run', () => {
    const tikz = tikzManifest(manifest);
    expect(tikz['name']).toBe('@acadus-io/tikz');
    expect(tikz['version']).toBe(manifest['version']);
    expect(tikz['license']).toBe('SEE LICENSE IN notices/README.md');
    for (const key of ['bin', 'scripts', 'dependencies']) expect(tikz).not.toHaveProperty(key);
  });

  it('is refused without the diagram engine or its licence notices', () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'acadus-pack-test-'));
    try {
      expect(missingFiles(folder)).toContain('notices/README.md');
      for (const file of TIKZ_REQUIRED_FILES) {
        mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
        writeFileSync(path.join(folder, file), '');
      }
      expect(missingFiles(folder)).toEqual([]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
