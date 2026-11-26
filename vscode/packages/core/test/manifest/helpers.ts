import { readFileSync } from 'node:fs';
import { fixturePath } from '@acadus/test-fixtures';
import { InMemoryFileSystem } from '../../src/testing';
import { ArtifactManifestParser } from '../../src/manifest';

export const ROOT = '/project';

/** Text of a file under `fixtures/plugin-testdata`. */
export function pluginFixture(...segments: string[]): string {
  return readFileSync(fixturePath('plugin-testdata', ...segments), 'utf8');
}

/** An in-memory project with the given files (keys are project-relative paths). */
export function memoryProject(files: Record<string, string> = {}): InMemoryFileSystem {
  const fs = new InMemoryFileSystem();
  fs.setFile(`${ROOT}/.keep`, '');
  for (const [relative, content] of Object.entries(files))
    fs.setFile(`${ROOT}/${relative}`, content);
  return fs;
}

export function parserFor(files: Record<string, string> = {}): ArtifactManifestParser {
  return new ArtifactManifestParser(memoryProject(files), ROOT);
}

/** `version: 1` manifest text with one producer, for the `tests` cases. */
export function testsManifest(testsYaml: string): string {
  const indented = testsYaml
    .split('\n')
    .map((line) => `      ${line}`)
    .join('\n');
  return (
    'version: 1\nproducers:\n' +
    '  - id: calibration\n' +
    '    script: scripts/calibration.py\n' +
    '    artifacts:\n' +
    '      - {id: err, kind: value, path: out/c.json, selector: "$.error"}\n' +
    '    tests:\n' +
    `${indented}\n`
  );
}

/** The one element of a list; fails the test otherwise (Kotlin's `single()`). */
export function only<T>(items: readonly T[]): T {
  if (items.length !== 1) throw new Error(`expected exactly one element, got ${items.length}`);
  return items[0] as T;
}
