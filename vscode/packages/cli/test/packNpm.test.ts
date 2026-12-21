import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PUBLISHED_NAME, publishedManifest } from '../scripts/pack-npm.mjs';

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
});
