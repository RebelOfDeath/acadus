import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findOffenders, listSourceFiles, repoRoot } from './scan';

const coreDir = path.join(repoRoot, 'packages', 'core');

/** The module name is joined from parts so that this file does not match its own patterns. */
const vscode = ['vs', 'code'].join('');
const vscodeImportPatterns: RegExp[] = [
  new RegExp(`\\bfrom\\s*['"\`]${vscode}(/[^'"\`]*)?['"\`]`),
  new RegExp(`\\bimport\\s*['"\`]${vscode}(/[^'"\`]*)?['"\`]`),
  new RegExp(`\\bimport\\s*\\(\\s*['"\`]${vscode}(/[^'"\`]*)?['"\`]`),
  new RegExp(`\\brequire\\s*\\(\\s*['"\`]${vscode}(/[^'"\`]*)?['"\`]`),
  new RegExp(`@types/${vscode}`),
  new RegExp(`<reference\\s+types=['"]${vscode}['"]`),
];

describe('packages/core stays free of the editor API', () => {
  it('no source or test file under packages/core imports vscode', async () => {
    const offenders = await findOffenders([coreDir], vscodeImportPatterns);
    expect(
      offenders,
      'packages/core runs under plain Node. Go through an interface in packages/core/src/contracts/.',
    ).toEqual([]);
  });

  it('the scan sees the core sources', async () => {
    const files = await listSourceFiles(path.join(coreDir, 'src'));
    expect(files.length).toBeGreaterThan(0);
  });

  it('the patterns catch every way of importing the module', () => {
    const q = "'";
    const samples = [
      `import * as x from ${q}${vscode}${q};`,
      `import { window } from "${vscode}"`,
      `import type { Uri } from ${q}${vscode}${q}`,
      `export * from ${q}${vscode}${q}`,
      `import ${q}${vscode}${q};`,
      `const v = require(${q}${vscode}${q});`,
      `const v = await import(${q}${vscode}${q});`,
      `import x from ${q}${vscode}/something${q}`,
      `/// <reference types="${vscode}" />`,
      `import "@types/${vscode}"`,
    ];
    for (const sample of samples) {
      expect(
        vscodeImportPatterns.some((pattern) => pattern.test(sample)),
        sample,
      ).toBe(true);
    }
  });

  it('the patterns leave unrelated imports alone', () => {
    const samples = [
      `import path from 'node:path';`,
      `import { x } from './vscodeLike';`,
      `import { y } from 'vscode-uri';`,
      `const note = 'the vscode window';`,
    ];
    for (const sample of samples) {
      expect(
        vscodeImportPatterns.some((pattern) => pattern.test(sample)),
        sample,
      ).toBe(false);
    }
  });

  it('package.json and tsconfig.json of core do not pull the editor API in', async () => {
    const pkg = JSON.parse(await readFile(path.join(coreDir, 'package.json'), 'utf8')) as Record<
      string,
      Record<string, string> | undefined
    >;
    for (const section of ['dependencies', 'devDependencies', 'peerDependencies']) {
      expect(Object.keys(pkg[section] ?? {})).not.toContain(vscode);
      expect(Object.keys(pkg[section] ?? {})).not.toContain(`@types/${vscode}`);
    }
    const tsconfig = JSON.parse(await readFile(path.join(coreDir, 'tsconfig.json'), 'utf8')) as {
      compilerOptions?: { types?: string[] };
    };
    expect(tsconfig.compilerOptions?.types).toEqual(['node']);
  });
});
