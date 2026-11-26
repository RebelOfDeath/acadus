/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call -- the shared fixtures are untyped JSON */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDiskTree } from '../../src/node';
import {
  canonicalJsonOfText,
  encodeCanonicalJson,
  extractValue,
  formatValue,
  formatValueStrict,
  formattedValueOf,
  inputPaths,
  inputsHashV1,
  inputsHashV2,
  outputHashOf,
  parseLosslessJson,
  type JsonObjectNode,
  UnsupportedFormatError,
} from '../../src/runformat';
import { useTempProjects } from '../../src/testing/vitest';
import {
  applyCaseMtimes,
  artifactOf,
  fixtureDir,
  loadCases,
  producerOf,
  writeCaseFiles,
} from './fixtureCases';

/** Cases the port does not support: `<folder>/<name>` to the reason. A listed case that passes fails the test. */
export const UNSUPPORTED: Record<string, string> = {};

const projects = useTempProjects();

describe('run format fixtures: fingerprints', () => {
  it('reproduces every hash of the fingerprint cases', async () => {
    const cases = await loadCases('fingerprint');
    expect(cases.length).toBeGreaterThan(20);
    for (const [name, c] of cases) {
      const project = await projects.create();
      await writeCaseFiles(project.dir, c['files']);
      const { mkdir } = await import('node:fs/promises');
      for (const dir of c['dirs'] ?? [])
        await mkdir(path.join(project.dir, ...dir.split('/')), { recursive: true });
      if (c['mtimes_ms'] !== undefined) await applyCaseMtimes(project.dir, c['mtimes_ms']);

      const producer = producerOf(c['producer']);
      const tree = createDiskTree(project.dir);
      const expected = c['expect'];

      expect(await inputPaths(tree, producer), `${name}: input paths`).toEqual(
        expected.input_paths,
      );
      const identity = c['environment_identity'];
      // Params go in as read from the case file, so number literals are as the case wrote them.
      const caseNode = parseLosslessJson(
        await readFile(fixtureDir('fingerprint', `${name}.json`), 'utf8'),
      ) as JsonObjectNode;
      const params = caseNode.entries.get('params') as JsonObjectNode | undefined;
      expect(
        await inputsHashV2(tree, producer, identity, params, c['seed']),
        `${name}: inputs hash`,
      ).toBe(expected.inputs_hash);
      if (expected.params_canonical !== undefined) {
        expect(encodeCanonicalJson(params!), `${name}: canonical params`).toBe(
          expected.params_canonical,
        );
      }
      expect(
        await inputsHashV1(tree, producer, c['legacy_env_signature']),
        `${name}: version 1 inputs hash`,
      ).toBe(expected.inputs_hash_v1);

      const outputOf = async (a: (typeof producer.artifacts)[number]): Promise<string | null> => {
        const file = path.join(project.dir, ...a.path.split('/'));
        const bytes: Uint8Array | null = await readFile(file).catch(() => null);
        return outputHashOf(a, bytes);
      };
      for (const a of producer.artifacts) {
        expect(await outputOf(a), `${name}: output hash of ${a.id}`).toBe(
          expected.outputs_hash[a.id] ?? null,
        );
      }
      expect(
        Object.keys(expected.outputs_hash).sort(),
        `${name}: every artifact has a hash entry`,
      ).toEqual(producer.artifacts.map((a) => a.id).sort());
      for (const [id, value] of Object.entries<string | null>(expected.formatted_values)) {
        const a = producer.artifacts.find((x) => x.id === id)!;
        const bytes = await readFile(path.join(project.dir, ...a.path.split('/'))).catch(
          () => null,
        );
        expect(
          bytes === null ? null : formattedValueOf(a, bytes),
          `${name}: formatted value of ${id}`,
        ).toBe(value);
      }
    }
  });
});

describe('run format fixtures: values', () => {
  it('extracts and formats every case of values.json', async () => {
    const file = JSON.parse(await readFile(fixtureDir('values.json'), 'utf8'));
    const cases: Record<string, any>[] = file.cases;
    expect(cases.length).toBeGreaterThan(50);
    for (const c of cases) {
      const extracted = extractValue(c['content'], c['selector']);
      expect(extracted, `${c['name']}: extracted`).toBe(c['extracted'] ?? null);
      const expected = c['expected'] ?? null;
      if (c['unsupported'] === true) {
        expect(expected).toBeNull();
        expect(
          () => formatValueStrict(extracted!, c['format']),
          `${c['name']} must be refused`,
        ).toThrow(UnsupportedFormatError);
        continue;
      }
      if (extracted === null) {
        expect(expected, c['name']).toBeNull();
        continue;
      }
      expect(formatValueStrict(extracted, c['format']), `${c['name']}: hashed form`).toBe(expected);
      expect(formatValue(extracted, c['format']), `${c['name']}: shown form`).toBe(expected);
    }
  });
});

describe('run format fixtures: canonical JSON', () => {
  it('writes the canonical form of every case', async () => {
    const file = JSON.parse(await readFile(fixtureDir('canonical-json.json'), 'utf8'));
    for (const c of file.cases as { value: string; canonical: string }[]) {
      expect(canonicalJsonOfText(c.value), c.value).toBe(c.canonical);
    }
  });
});

describe('fixtures the port skips', () => {
  it('lists none', () => {
    expect(Object.keys(UNSUPPORTED)).toEqual([]);
    expect(artifactOf).toBeDefined();
  });
});
