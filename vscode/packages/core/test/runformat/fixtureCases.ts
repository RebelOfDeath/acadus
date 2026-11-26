/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call -- the shared fixtures are untyped JSON */
import { mkdir, readdir, readFile, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fixturePath } from '@acadus/test-fixtures';
import type { ArtifactDecl, Producer } from '../../src/model/provenance';

/** One JSON object of the shared run format fixtures. */
export type Case = Record<string, unknown> & { name: string };

export function fixtureDir(...segments: string[]): string {
  return fixturePath('run-format', ...segments);
}

/** Every `*.json` case of a folder, sorted by name, as `[file stem, parsed case]`. */
export async function loadCases(folder: string): Promise<[string, Record<string, any>][]> {
  const files = (await readdir(fixtureDir(folder))).filter((f) => f.endsWith('.json')).sort();
  const out: [string, Record<string, any>][] = [];
  for (const file of files) {
    out.push([
      file.replace(/\.json$/, ''),
      JSON.parse(await readFile(fixtureDir(folder, file), 'utf8')) as Record<string, any>,
    ]);
  }
  return out;
}

/** Create the files of a case (`{text}` or `{base64}` per path) under `dir`. */
export async function writeCaseFiles(dir: string, files: Record<string, any>): Promise<void> {
  for (const [rel, spec] of Object.entries(files)) {
    const target = path.join(dir, ...rel.split('/'));
    await mkdir(path.dirname(target), { recursive: true });
    if (typeof spec.text === 'string') await writeFile(target, Buffer.from(spec.text, 'utf8'));
    if (typeof spec.base64 === 'string')
      await writeFile(target, Buffer.from(spec.base64, 'base64'));
  }
}

export async function applyCaseMtimes(dir: string, mtimes: Record<string, number>): Promise<void> {
  for (const [rel, ms] of Object.entries(mtimes)) {
    const seconds = ms / 1000;
    await utimes(path.join(dir, ...rel.split('/')), seconds, seconds);
  }
}

export function producerOf(raw: Record<string, any>): Producer {
  return {
    id: raw['id'],
    script: raw['script'],
    interpreter: 'project',
    inputs: raw['inputs'] ?? [],
    artifacts: (raw['artifacts'] ?? []).map(artifactOf),
    args: raw['args'] ?? [],
    env: raw['env'] ?? {},
    tests: [],
  };
}

export function artifactOf(raw: Record<string, any>): ArtifactDecl {
  return {
    id: raw['id'],
    kind: raw['kind'],
    path: raw['path'],
    selector: raw['selector'] ?? null,
    format: raw['format'] ?? null,
  };
}
