import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { ImplementationRecord } from '../../src';
import { NodeFileSystem } from '../../src';
import {
  allRecords,
  decodeRecord,
  encodeRecord,
  readRecordFile,
  recordFile,
  recordPath,
  writeRecord,
} from '../../src/implementation';
import { implementationRecordSchema } from '../../src/schemas';
import { useTempProjects } from '../../src/testing/vitest';
import { SchemaCheck } from './schemaCheck';

const temp = useTempProjects();
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });
const fs = new NodeFileSystem();
const COMMIT = 'a'.repeat(40);

function record(overrides: Partial<ImplementationRecord> = {}): ImplementationRecord {
  return {
    format: 'acadus-implementation/1',
    id: 'impl-trust-probe-abc123',
    plan: 'plan-trust-probe-m4n8r1',
    idea: { idea: 'idea-trust-probe-l5hip2', version: 2, kb: 'kb-3vw0f207sqhmnf7wbj3bk3fda8' },
    agent: { job_id: 'implement-20261031T100000-abc123', engine: 'claude-cli', model: null },
    branch: 'acadus/plan-trust-probe-m4n8r1',
    base_commit: COMMIT,
    head_commit: null,
    producers: [],
    checks: [],
    suggestions: [],
    state: 'running',
    created_at: '2026-10-31T10:00:00Z',
    ended_at: null,
    ...overrides,
  };
}

const KOTLIN_RUNNING = `{
    "format": "acadus-implementation/1",
    "id": "impl-trust-probe-abc123",
    "plan": "plan-trust-probe-m4n8r1",
    "idea": {
        "idea": "idea-trust-probe-l5hip2",
        "version": 2,
        "kb": "kb-3vw0f207sqhmnf7wbj3bk3fda8"
    },
    "agent": {
        "job_id": "implement-20261031T100000-abc123",
        "engine": "claude-cli",
        "model": null
    },
    "branch": "acadus/plan-trust-probe-m4n8r1",
    "base_commit": "${COMMIT}",
    "head_commit": null,
    "producers": [],
    "checks": [],
    "suggestions": [],
    "state": "running",
    "created_at": "2026-10-31T10:00:00Z",
    "ended_at": null
}
`;

describe('implementation records', () => {
  it('encodes the exact text the Kotlin plugin writes (key order, nulls, four-space indent)', () => {
    expect(encodeRecord(record())).toBe(KOTLIN_RUNNING);
  });

  it('writes checks with every key, nulls included, and a final line end', () => {
    const done = record({
      state: 'done',
      head_commit: 'b'.repeat(40),
      ended_at: '2026-10-31T10:30:00Z',
      producers: ['probe'],
      checks: [
        { check: 'manifest-valid', status: 'passed', message: null },
        { check: 'smoke-run', status: 'failed', message: 'run probe-1: "bad" \\ input' },
      ],
    });
    const text = encodeRecord(done);
    expect(text.endsWith('}\n')).toBe(true);
    expect(text).toContain(
      '"checks": [\n        {\n            "check": "manifest-valid",\n            "status": "passed",\n            "message": null\n        },',
    );
    expect(JSON.parse(text)).toEqual(done);
  });

  it('writes null for a missing kb, model and message and an empty list for missing suggestions', () => {
    const sparse = {
      ...record(),
      idea: { idea: 'idea-trust-probe-l5hip2', version: 1 },
      agent: { job_id: 'j', engine: 'e' },
      checks: [{ check: 'c', status: 'passed' as const }],
    } as ImplementationRecord;
    delete (sparse as Partial<ImplementationRecord>).suggestions;
    const parsed = JSON.parse(encodeRecord(sparse)) as ImplementationRecord;
    expect(parsed.idea.kb).toBeNull();
    expect(parsed.agent.model).toBeNull();
    expect(parsed.checks[0]?.message).toBeNull();
    expect(parsed.suggestions).toEqual([]);
  });

  it('a record written by the port validates against acadus-exp and the zod schema, and reads back equal', async () => {
    const dir = (await temp.create()).dir;
    const done = record({
      state: 'done',
      head_commit: 'b'.repeat(40),
      ended_at: '2026-10-31T10:30:00Z',
      producers: ['probe'],
      checks: [{ check: 'smoke-run', status: 'passed', message: 'probe-1' }],
      suggestions: ['2026-10-31-ideation-suggest-p1'],
    });
    const file = await writeRecord(fs, dir, done);
    expect(file).toBe(recordFile(dir, done.id));
    const json = JSON.parse(await readFile(file, 'utf8')) as unknown;
    expect(SchemaCheck.implementationRecord().validate(json)).toEqual([]);
    expect(implementationRecordSchema.safeParse(json).success).toBe(true);
    expect(await readRecordFile(fs, file)).toEqual(done);
  });

  it('a record from the Kotlin plugin round-trips without change', async () => {
    const dir = (await temp.create()).dir;
    const file = recordFile(dir, 'impl-trust-probe-abc123');
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, KOTLIN_RUNNING);
    const read = (await readRecordFile(fs, file))!;
    expect(encodeRecord(read)).toBe(KOTLIN_RUNNING);
  });

  it('writes through a temporary file and leaves none behind', async () => {
    const dir = (await temp.create()).dir;
    await writeRecord(fs, dir, record());
    const names = await readdir(path.join(dir, '.acadus', 'implementations'));
    expect(names).toEqual(['impl-trust-probe-abc123.json']);
  });

  it('replaces an earlier record of the same id', async () => {
    const dir = (await temp.create()).dir;
    await writeRecord(fs, dir, record());
    await writeRecord(fs, dir, record({ state: 'failed', head_commit: COMMIT, ended_at: 'x' }));
    expect((await readRecordFile(fs, recordFile(dir, 'impl-trust-probe-abc123')))?.state).toBe(
      'failed',
    );
  });

  it('the reader ignores unknown keys and fills what the format allows to be missing', () => {
    const json = JSON.parse(KOTLIN_RUNNING) as Record<string, unknown>;
    json['future'] = { a: 1 };
    delete json['suggestions'];
    delete json['format'];
    (json['idea'] as Record<string, unknown>)['extra'] = true;
    const decoded = decodeRecord(json)!;
    expect(decoded.suggestions).toEqual([]);
    expect(decoded.format).toBe('acadus-implementation/1');
    expect(decoded).not.toHaveProperty('future');
    expect(decoded.idea).toEqual({
      idea: 'idea-trust-probe-l5hip2',
      version: 2,
      kb: 'kb-3vw0f207sqhmnf7wbj3bk3fda8',
    });
  });

  it('a missing model, message, head or end reads as null (acadus-exp allows it)', () => {
    const json = JSON.parse(KOTLIN_RUNNING) as Record<string, unknown>;
    delete (json['agent'] as Record<string, unknown>)['model'];
    delete json['head_commit'];
    delete json['ended_at'];
    json['checks'] = [{ check: 'c', status: 'passed' }];
    const decoded = decodeRecord(json)!;
    expect(decoded.agent.model).toBeNull();
    expect(decoded.head_commit).toBeNull();
    expect(decoded.ended_at).toBeNull();
    expect(decoded.checks[0]?.message).toBeNull();
  });

  it('returns undefined for what is not a record', async () => {
    const base = JSON.parse(KOTLIN_RUNNING) as Record<string, unknown>;
    const broken: Record<string, unknown>[] = [
      { ...base, id: 5 },
      { ...base, plan: undefined },
      { ...base, idea: 'x' },
      { ...base, idea: { idea: 'a', version: 'two' } },
      { ...base, idea: { idea: 'a', version: 1.5 } },
      { ...base, agent: { engine: 'e', model: null } },
      { ...base, producers: [1] },
      { ...base, suggestions: 'p' },
      { ...base, checks: [{ check: 'c' }] },
      { ...base, checks: 'none' },
      { ...base, head_commit: 5 },
      { ...base, format: 1 },
    ];
    for (const value of broken) expect(decodeRecord(value), JSON.stringify(value)).toBeUndefined();
    for (const value of [null, 5, 'x', [], undefined]) expect(decodeRecord(value)).toBeUndefined();

    const dir = (await temp.create()).dir;
    const file = path.join(dir, 'bad.json');
    await writeFile(file, '{not json');
    expect(await readRecordFile(fs, file)).toBeUndefined();
    expect(await readRecordFile(fs, path.join(dir, 'missing.json'))).toBeUndefined();
  });

  it('all() lists records newest first and skips files that do not decode and other files', async () => {
    const dir = (await temp.create()).dir;
    await writeRecord(fs, dir, record({ id: 'impl-a-aaaaaa', created_at: '2026-10-01T00:00:00Z' }));
    await writeRecord(fs, dir, record({ id: 'impl-b-bbbbbb', created_at: '2026-10-03T00:00:00Z' }));
    await writeRecord(fs, dir, record({ id: 'impl-c-cccccc', created_at: '2026-10-02T00:00:00Z' }));
    const folder = path.join(dir, '.acadus', 'implementations');
    await writeFile(path.join(folder, 'broken.json'), '{}');
    await writeFile(path.join(folder, 'notes.txt'), 'hi');
    await writeFile(path.join(folder, 'impl-d-dddddd.json.tmp'), '{}');
    expect((await allRecords(fs, dir)).map((r) => r.id)).toEqual([
      'impl-b-bbbbbb',
      'impl-c-cccccc',
      'impl-a-aaaaaa',
    ]);
  });

  it('all() of a folder without records is empty', async () => {
    const dir = (await temp.create()).dir;
    expect(await allRecords(fs, dir)).toEqual([]);
    expect(await allRecords(fs, path.join(dir, 'does-not-exist'))).toEqual([]);
  });

  it('the project-relative path uses slashes', () => {
    expect(recordPath('impl-a-aaaaaa')).toBe('.acadus/implementations/impl-a-aaaaaa.json');
  });

  it('the fixture schema rejects a running record that has an end time and a done record without a head', () => {
    const check = SchemaCheck.implementationRecord();
    expect(check.validate(JSON.parse(encodeRecord(record())))).toEqual([]);
    expect(check.validate(JSON.parse(encodeRecord(record({ ended_at: 'x' }))))).not.toEqual([]);
    expect(
      check.validate(JSON.parse(encodeRecord(record({ state: 'done', ended_at: 'x' })))),
    ).not.toEqual([]);
    expect(check.validate(JSON.parse(encodeRecord(record({ id: 'impl-Bad' }))))).not.toEqual([]);
    expect(
      check.validate({ ...(JSON.parse(KOTLIN_RUNNING) as object), format: 'other' }),
    ).not.toEqual([]);
  });
});
