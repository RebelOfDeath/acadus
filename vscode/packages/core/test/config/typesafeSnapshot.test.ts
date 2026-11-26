import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fixturePath } from '@acadus/test-fixtures';
import { type ConfigDocument, HoconConfigReader, buildLayeredConfig } from '../../src/config';
import { InMemoryFileSystem } from '../../src/testing';

/**
 * The 115 cases of the HOCON spike, each with the result Typesafe Config 1.4.3 gave. A case passes when
 * the reader gives the same resolved configuration, the same layer failures, the same api-key handling,
 * the same explicit-override view and the same typed reads. The cases in KNOWN_DIVERGENCES differ from
 * Typesafe (docs/spikes/hocon.md); they are expected to fail, and the test says so when one starts to
 * pass, so the list stays true.
 */

interface TypesafeResult {
  full: unknown;
  override: unknown;
  errors: string[];
  keyRemoved: boolean;
  typed: Record<string, unknown>;
}
interface Case {
  group: string;
  note?: string;
  files: Record<string, string>;
  typed?: string;
  typesafe: TypesafeResult;
}

const snapshot = JSON.parse(
  readFileSync(fixturePath('config', 'typesafe-1.4.3.json'), 'utf8'),
) as Record<string, Case>;

/** Cases where `@o3co/ts.hocon` differs from Typesafe, with the reason. */
const KNOWN_DIVERGENCES: Record<string, string> = {
  'unquoted-url-with-slashes':
    'Typesafe rejects `https://...` unquoted; the library reads "https:"',
  'missing-value':
    '`a =` then a new line: Typesafe rejects it; the library reads the next line as the value',
  'optional-env-override-idiom-unset':
    'a nested key followed by `= ${?UNSET}` takes the fallback layer value instead of keeping the earlier one',
  'numbers-as-text':
    'an integer beyond 64 bits is a number in the library and a string in Typesafe',
  durations: 'a duration of 1us is 0.001 ms in the library; Typesafe truncates to 0',
  'typed-accessors-on-numbers': 'getInt on 2.5 is an error in the library; Typesafe truncates to 2',
};

const ENV = {
  PATH: '/usr/bin',
  HOME: '/home/tester',
  ACADUS_SPIKE_ENV: 'hello',
  ACADUS_SPIKE_EMPTY: '',
};
const DIR = '/case';

function canon(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canon);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canon((value as Record<string, unknown>)[key])]),
    );
  }
  return Object.is(value, -0) ? 0 : value;
}

function typedRead(document: ConfigDocument, line: string): unknown {
  const [kind, ...rest] = line.trim().split(/\s+/);
  const key = rest.join(' ');
  try {
    switch (kind) {
      case 'string':
        return document.getString(key);
      case 'int':
        return document.getInt(key);
      case 'double':
        return document.getDouble(key);
      case 'bool':
        return document.getBoolean(key);
      case 'duration-ms':
        return document.getDurationMs(key);
      case 'bytes':
        return document.getBytes(key);
      case 'has':
        return document.has(key);
      default:
        return '?';
    }
  } catch {
    return { error: true };
  }
}

async function run(testCase: Case) {
  const fs = new InMemoryFileSystem();
  for (const [name, text] of Object.entries(testCase.files)) fs.setFile(`${DIR}/${name}`, text);
  const layer = (name: string) =>
    name in testCase.files ? { text: testCase.files[name] ?? '', baseDir: DIR } : null;
  const built = await buildLayeredConfig(
    new HoconConfigReader(),
    {
      reference: layer('reference.conf'),
      user: layer('user.conf'),
      project: layer('project.conf'),
    },
    { readFile: (file) => fs.readText(file), env: ENV },
  );
  const errors: string[] = [...built.failedLayers];
  if (built.full instanceof Error) errors.push('resolve');
  const typed: Record<string, unknown> = {};
  if (!(built.full instanceof Error) && testCase.typed) {
    for (const line of testCase.typed.split('\n')) {
      if (line.trim() === '' || line.startsWith('#')) continue;
      const [kind, ...rest] = line.trim().split(/\s+/);
      typed[`${kind} ${rest.join(' ')}`] = typedRead(built.full, line);
    }
  }
  let override: unknown;
  try {
    override = built.override.resolve({ allowUnresolved: true }).toObject();
  } catch {
    override = '<unresolved>';
  }
  return {
    full: built.full instanceof Error ? null : built.full.toObject(),
    override,
    errors,
    keyRemoved: built.apiKeyRemoved,
    typed,
  };
}

function expectSameAsTypesafe(
  got: Awaited<ReturnType<typeof run>>,
  expected: TypesafeResult,
): void {
  // Typesafe's `override` stage comes from resolving the explicit-override view with `allowUnresolved`,
  // which `AcadusConfig` never does (it reads that view without resolving), so it is not compared.
  expect([...got.errors].sort()).toEqual(expected.errors.filter((e) => e !== 'override').sort());
  expect(canon(got.full)).toEqual(canon(expected.full));
  expect(got.keyRemoved).toBe(expected.keyRemoved);
  if (expected.override !== '<unresolved>' && expected.override !== null) {
    expect(canon(got.override)).toEqual(canon(expected.override));
  }
  for (const [key, value] of Object.entries(expected.typed)) {
    const mine = got.typed[key];
    if (value !== null && typeof value === 'object' && 'error' in value) {
      expect(mine, key).toMatchObject({ error: true });
    } else {
      expect(canon(mine), key).toEqual(canon(value));
    }
  }
}

describe('HOCON reader against the Typesafe Config 1.4.3 snapshot', () => {
  it('has the 115 cases of the spike', () => {
    expect(Object.keys(snapshot)).toHaveLength(115);
  });

  it('keeps the known divergences to cases that exist', () => {
    for (const name of Object.keys(KNOWN_DIVERGENCES)) expect(snapshot[name], name).toBeDefined();
  });

  for (const [name, testCase] of Object.entries(snapshot)) {
    const known = KNOWN_DIVERGENCES[name];
    const body = async () => {
      expectSameAsTypesafe(await run(testCase), testCase.typesafe);
    };
    if (known !== undefined) {
      // known: fails today; `it.fails` reports when the library is fixed and the entry can go
      it.fails(`known divergence: ${name} (${known})`, body);
    } else {
      it(`${testCase.group}: ${name}`, body);
    }
  }
});
