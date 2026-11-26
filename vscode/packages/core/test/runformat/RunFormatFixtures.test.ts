/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call -- the shared fixtures are untyped JSON */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDiskTree } from '../../src/node';
import {
  buildRunExport,
  encodeRunExportWithinLimit,
  encodeRunRecord,
  parseRunRecord,
  readRunRecordVersion,
  RunExportError,
} from '../../src/records';
import { runExportSchema } from '../../src/schemas';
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
import { createGitHead, git } from '../git/gitSupport';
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

/** Drops keys whose value is null, at every depth: a reader treats a JSON null like an absent key. */
function withoutNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutNulls);
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== null)
        .map(([k, v]) => [k, withoutNulls(v)]),
    );
  }
  return value;
}

describe('run format fixtures: records', () => {
  it('reads every record and writes it back in the version 2 form', async () => {
    const cases = await loadCases('records');
    expect(cases.length).toBeGreaterThan(5);
    for (const [name, c] of cases) {
      const text = JSON.stringify(c['input']);
      const record = parseRunRecord(text, c['file_id'] ?? null);
      expect(readRunRecordVersion(text), `${name}: read version`).toBe(c['expect'].read_version);
      const written = JSON.parse(encodeRunRecord(record)) as unknown;
      expect(withoutNulls(written), `${name}: loaded and written back`).toEqual(
        withoutNulls(c['expect'].loaded),
      );
    }
  });
});

describe('run format fixtures: exports', () => {
  it('builds every export and refuses with the listed code', async () => {
    const cases = await loadCases('exports');
    expect(cases.length).toBeGreaterThan(20);
    for (const [name, c] of cases) {
      const fileId: string | null = c['file_id'] ?? null;
      const recordJson = { ...c['record'] };
      if (c['pad_params_bytes'] !== undefined)
        recordJson['params'] = { pad: 'x'.repeat(c['pad_params_bytes']) };
      const expected = c['expect'];
      try {
        const record = parseRunRecord(JSON.stringify(recordJson), fileId);
        const document = buildRunExport(
          c['project'],
          record,
          fileId ?? '',
          record.tests ?? [],
          'acadus-run/2',
        );
        const text = encodeRunExportWithinLimit(document);
        expect(
          expected.export,
          `${name}: expected refusal '${String(expected.refused)}' but got an export`,
        ).toBeDefined();
        expect(withoutNulls(JSON.parse(text)), `${name}: export`).toEqual(
          withoutNulls(expected.export),
        );
        expect(text.endsWith('}\n'), `${name}: ends with a newline`).toBe(true);
        expect(text, `${name}: four-space indent`).toContain('\n    "project"');
        expect(
          runExportSchema.safeParse(JSON.parse(text)).success,
          `${name}: valid for the schema`,
        ).toBe(true);
      } catch (error) {
        if (!(error instanceof RunExportError)) throw error;
        expect(error.code, `${name}: refusal code (${error.message})`).toBe(expected.refused);
      }
    }
  });
});

describe('run format fixtures: git', () => {
  it('reports the commit, the dirty flag and the patch hash of every case', async () => {
    const cases = await loadCases('git');
    expect(cases.length).toBeGreaterThan(10);
    const gitHead = createGitHead();
    for (const [name, c] of cases) {
      const project = await projects.create();
      const dir = project.dir;
      const setup = c['git'];
      await writeCaseFiles(dir, c['files']);
      if (typeof setup.gitignore === 'string')
        await writeFile(path.join(dir, '.gitignore'), setup.gitignore);
      if (setup.init === true) {
        await git(dir, 'init', '-q', '-b', 'main');
        const commit: string[] = setup.commit ?? [];
        if (commit.length > 0) {
          const extra = setup.gitignore === undefined ? [] : ['.gitignore'];
          await git(dir, 'add', '--', ...commit, ...extra);
          await git(dir, 'commit', '-q', '-m', 'init');
        }
      }
      await writeCaseFiles(dir, setup.then_files ?? {});
      const stage: string[] = setup.stage ?? [];
      if (stage.length > 0) await git(dir, 'add', '--', ...stage);

      const state = await gitHead.inspect(path.join(dir, ...(c['script'] as string).split('/')), {
        ownFiles: c['own_files'] ?? [],
        ownBase: dir,
      });
      const expected = c['expect'];
      expect(state.inGit, `${name}: in git`).toBe(expected.in_git);
      expect(state.commit !== null, `${name}: has a commit`).toBe(expected.has_commit);
      expect(state.dirty, `${name}: dirty`).toBe(expected.dirty);
      expect(state.patchHash, `${name}: patch hash`).toBe(expected.patch_hash ?? null);
    }
  });
});

describe('fixtures the port skips', () => {
  it('lists none', () => {
    expect(Object.keys(UNSUPPORTED)).toEqual([]);
    expect(artifactOf).toBeDefined();
  });
});
