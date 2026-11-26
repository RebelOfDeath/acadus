import { describe, expect, it } from 'vitest';
import {
  runRecordFileSchema,
  runRecordV1Schema,
  runRecordV2Schema,
  runRecordVersion,
  safeParse,
} from '../../src/schemas';
import type { RunRecord } from '../../src/model';
import { jsonCases, omit } from './helpers';

const V2 = {
  schema_version: 2,
  run_id: 'train-2026-10-31T12-00-00-000',
  producer_id: 'train',
  runner: 'built-in',
  state: 'finished',
  state_history: [{ state: 'finished', at: '2026-10-31T12:00:01.000Z' }],
  timestamp: '2026-10-31T12:00:00.000Z',
};

function issues(input: unknown): string[] {
  const outcome = safeParse(runRecordFileSchema, input);
  return outcome.ok ? [] : outcome.issues;
}

describe('run record fixtures of acadus-exp (copied by the plugin)', () => {
  const cases = jsonCases('run-format', 'records');

  it('has the fixture files', () => {
    expect(cases.length).toBeGreaterThanOrEqual(10);
  });

  it.each(cases)(
    '%s: the input is accepted and its version is the one the case expects',
    (_name, fixture) => {
      const outcome = safeParse(runRecordFileSchema, fixture['input']);
      expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
      const expected = (fixture['expect'] as { read_version: number }).read_version;
      expect(runRecordVersion(fixture['input'])).toBe(expected);
    },
  );

  it.each(cases)('%s: the loaded record is a valid version 2 record', (_name, fixture) => {
    const loaded = (fixture['expect'] as { loaded: unknown }).loaded;
    const outcome = safeParse(runRecordV2Schema, loaded);
    expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
  });

  it('keeps every key of the input (nothing is dropped except explicit nulls)', () => {
    const [, fixture] = cases.find(([name]) => name === 'v2-remote-finished.json') ?? [];
    const input = (fixture as { input: Record<string, unknown> }).input;
    const outcome = safeParse(runRecordFileSchema, input);
    expect(outcome.ok && outcome.value).toEqual(input);
  });
});

describe('run record versions', () => {
  it('no schema_version, a null one, and 1 are version 1; 2 is version 2', () => {
    expect(runRecordVersion({ producer_id: 'p' })).toBe(1);
    expect(runRecordVersion({ producer_id: 'p', schema_version: null })).toBe(1);
    expect(runRecordVersion({ schema_version: 1 })).toBe(1);
    expect(runRecordVersion({ schema_version: 2 })).toBe(2);
  });

  it('anything else is no version', () => {
    expect(runRecordVersion({ schema_version: 3 })).toBeUndefined();
    expect(runRecordVersion({ schema_version: '2' })).toBeUndefined();
    expect(runRecordVersion({ schema_version: 2.5 })).toBeUndefined();
    expect(runRecordVersion([])).toBeUndefined();
    expect(runRecordVersion('x')).toBeUndefined();
    expect(runRecordVersion(null)).toBeUndefined();
  });

  it('refuses an unsupported schema_version with its value in the message', () => {
    expect(issues({ ...V2, schema_version: 3 })).toEqual([
      'schema_version: unsupported schema_version 3',
    ]);
    expect(issues({ ...V2, schema_version: '2' })).toEqual([
      'schema_version: unsupported schema_version "2"',
    ]);
  });

  it('refuses text that is not a record object', () => {
    expect(issues('x')).toEqual(['(root): a run record is a JSON object']);
    expect(issues([V2])).toEqual(['(root): a run record is a JSON object']);
    expect(issues(null)).toEqual(['(root): a run record is a JSON object']);
  });
});

describe('version 1', () => {
  it('needs only producer_id; run_id is the caller file-name fallback', () => {
    expect(issues({ producer_id: 'p' })).toEqual([]);
    const outcome = safeParse(runRecordV1Schema, { producer_id: 'p' });
    expect(outcome.ok && outcome.value.run_id).toBeUndefined();
  });

  it('refuses a record without producer_id', () => {
    expect(issues({ script: 's.py' })[0]).toMatch(/^producer_id: /);
    expect(issues({ producer_id: 3 })[0]).toMatch(/^producer_id: /);
  });

  it('treats explicit nulls as absent keys', () => {
    const outcome = safeParse(runRecordFileSchema, {
      producer_id: 'p',
      exit_code: null,
      env_signature: null,
      stderr_file: null,
      timestamp: null,
    });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect('exit_code' in outcome.value).toBe(false);
      expect('env_signature' in outcome.value).toBe(false);
      // timestamp keeps its key: a version 2 record must carry it.
      expect(outcome.value.timestamp).toBeNull();
    }
  });

  it('accepts unicode producer ids and Windows-style paths', () => {
    expect(
      issues({
        producer_id: 'entraîner-模型',
        script: 'scripts\\entraîner.py',
        inputs: ['data\\raw.csv'],
        stdout_file: 'x\\y.out',
      }),
    ).toEqual([]);
  });

  it('refuses fields of the wrong type', () => {
    expect(issues({ producer_id: 'p', exit_code: '0' })[0]).toMatch(/^exit_code: /);
    expect(issues({ producer_id: 'p', timed_out: 'false' })[0]).toMatch(/^timed_out: /);
    expect(issues({ producer_id: 'p', inputs: 'a' })[0]).toMatch(/^inputs: /);
    expect(
      issues({ producer_id: 'p', artifacts: [{ id: 'a', kind: 'table', path: 'p' }] })[0],
    ).toMatch(/^artifacts\[0\]\.kind: /);
  });

  it('keeps unknown keys, such as aggregate_of', () => {
    const outcome = safeParse(runRecordFileSchema, {
      producer_id: 'lr-aggregate',
      aggregate_of: 'lr',
      future: { a: 1 },
    });
    expect(outcome.ok && (outcome.value as Record<string, unknown>)['aggregate_of']).toBe('lr');
  });
});

describe('version 2', () => {
  it('accepts the minimal record', () => {
    expect(issues(V2)).toEqual([]);
  });

  it.each(['run_id', 'producer_id', 'runner', 'state', 'state_history'])('needs %s', (key) => {
    const rest = omit(V2, key);
    expect(issues(rest)[0]).toMatch(new RegExp(`^${key}: `));
  });

  it('needs the key timestamp, and accepts null as its value', () => {
    const without = omit(V2, 'timestamp');
    expect(issues(without)[0]).toMatch(/^timestamp: /);
    expect(issues({ ...V2, timestamp: null })).toEqual([]);
  });

  it('refuses a state that is not one of the six', () => {
    expect(issues({ ...V2, state: 'paused' })[0]).toMatch(/^state: /);
    expect(issues({ ...V2, state_history: [{ state: 'paused', at: 'x' }] })[0]).toMatch(
      /^state_history\[0\]\.state: /,
    );
  });

  it('accepts every state', () => {
    for (const state of ['queued', 'running', 'finished', 'failed', 'cancelled', 'lost']) {
      expect(issues({ ...V2, state })).toEqual([]);
    }
  });

  it('has no exit_code while the run is running, and that is fine', () => {
    expect(
      issues({ ...V2, state: 'running', state_history: [{ state: 'running', at: 'x' }] }),
    ).toEqual([]);
  });

  it('accepts an empty state_history, as Kotlin does', () => {
    expect(issues({ ...V2, state_history: [] })).toEqual([]);
  });

  it('refuses an empty run_id', () => {
    expect(issues({ ...V2, run_id: '' })[0]).toMatch(/^run_id: /);
  });

  it('treats null optional keys as absent but keeps nested nulls untouched', () => {
    const outcome = safeParse(runRecordFileSchema, {
      ...V2,
      target: null,
      params: { a: null },
      seed: null,
    });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect('target' in outcome.value).toBe(false);
      expect((outcome.value as { params?: unknown }).params).toEqual({ a: null });
    }
  });

  it('accepts target, environment identity with details, and scheduler fields', () => {
    expect(
      issues({
        ...V2,
        runner: 'acadus-exp',
        target: {
          name: 'c',
          host: { kind: 'ssh', alias: 'x' },
          scheduler: { kind: 'slurm' },
          environment: { kind: 'apptainer' },
        },
        environment_identity: {
          kind: 'apptainer',
          identity: 'image=sha256:abc',
          details: { image: 'x' },
        },
        job_id: '8123456',
        scheduler_state: 'COMPLETED',
        seed: 0,
        params: { lr: 0.1, name: 'x' },
      }),
    ).toEqual([]);
  });

  it('accepts a large record with 10000 artifacts and 10000 inputs in reasonable time', () => {
    const artifacts = Array.from({ length: 10_000 }, (_, i) => ({
      id: `a${i}`,
      kind: 'figure',
      path: `f${i}.png`,
    }));
    const inputs = Array.from({ length: 10_000 }, (_, i) => `data/${i}.csv`);
    const started = performance.now();
    expect(issues({ ...V2, artifacts, inputs })).toEqual([]);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('type of the schema output', () => {
  it('a parsed version 2 record can be used as the RunRecord model', () => {
    const outcome = safeParse(runRecordV2Schema, V2);
    if (!outcome.ok) throw new Error('unexpected');
    const record: RunRecord = outcome.value;
    expect(record.state).toBe('finished');
  });
});
