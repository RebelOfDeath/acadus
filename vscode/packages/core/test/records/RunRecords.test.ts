import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RunRecord } from '../../src/model/runRecord';
import { RunState } from '../../src/model/runRecord';
import {
  encodeRunRecord,
  formatInstant,
  identityFromSignature,
  parseInstant,
  parseRunRecord,
  readRunRecordVersion,
  RunRecordError,
  timeFromRunId,
  transitionRunRecord,
} from '../../src/records';
import { NodeFileSystem } from '../../src/node';
import { InMemoryFileSystem } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';

const runId = 'train-2026-10-31T10-00-00-001';

function v2(): RunRecord {
  return {
    schema_version: 2,
    producer_id: 'train',
    script: 'scripts/train.py',
    inputs: ['data/raw.csv'],
    artifacts: [{ id: 'acc', kind: 'value', path: 'res/m.json', selector: '$.acc', format: '.1%' }],
    exit_code: 0,
    env_signature: { python_version: '3.12.4', deps_hash: 'sha256:abc' },
    timestamp: '2026-10-31T10:00:00.001Z',
    duration_ms: 1200,
    stdout_file: `${runId}.out`,
    timed_out: false,
    cancelled: false,
    run_id: runId,
    inputs_hash: `sha256:${'a'.repeat(64)}`,
    outputs_hash: { acc: `sha256:${'b'.repeat(64)}` },
    produced_at_commit: '0123456789abcdef0123456789abcdef01234567',
    produced_at: '2026-10-31T10:00:02.000Z',
    produced_dirty: true,
    in_git: true,
    tests: [{ idea: 'idea-x-k3x5q2', version: 2 }],
    runner: 'built-in',
    state: 'finished',
    state_history: [
      { state: 'running', at: '2026-10-31T10:00:00.001Z' },
      { state: 'finished', at: '2026-10-31T10:00:01.201Z' },
    ],
    fingerprint_version: 2,
    command: ['python3', '/p/scripts/train.py'],
    cwd: '/p',
    host_name: 'laptop',
    params: { lr: 0.1 },
    seed: 7,
    experiment_id: 'exp-1',
    environment_identity: {
      kind: 'bare',
      identity: 'lock=sha256:abc;python=3.12.4',
      details: { note: 'x' },
    },
    stdout_hash: `sha256:${'c'.repeat(64)}`,
    stderr_hash: `sha256:${'d'.repeat(64)}`,
    patch_hash: `sha256:${'e'.repeat(64)}`,
    started_at: '2026-10-31T10:00:00.001Z',
    ended_at: '2026-10-31T10:00:01.201Z',
  };
}

function reason(text: string, fileId: string | null = 'x-1'): string {
  try {
    parseRunRecord(text, fileId);
  } catch (error) {
    expect(error).toBeInstanceOf(RunRecordError);
    return (error as Error).message;
  }
  throw new Error(`expected a RunRecordError for ${text}`);
}

describe('RunRecords', () => {
  it('testVersion2RecordRoundTrips', () => {
    const text = encodeRunRecord(v2());
    expect(parseRunRecord(text, runId)).toEqual(v2());
    const o = JSON.parse(text) as Record<string, unknown>;
    expect(o['schema_version']).toBe(2);
    expect(o['runner']).toBe('built-in');
    expect(o['state']).toBe('finished');
    expect(readRunRecordVersion(text)).toBe(2);
    expect(text.endsWith('}\n')).toBe(true);
  });

  it('writes the keys in the order of the Kotlin record, four spaces deep', () => {
    const text = encodeRunRecord(v2());
    const keys = Object.keys(JSON.parse(text) as object);
    expect(keys.slice(0, 8)).toEqual([
      'schema_version',
      'producer_id',
      'script',
      'inputs',
      'artifacts',
      'exit_code',
      'env_signature',
      'timestamp',
    ]);
    expect(text).toContain('\n    "producer_id": "train",\n');
    expect(text).toContain('\n        {\n            "id": "acc",\n');
    expect(text.startsWith('{\n    "schema_version": 2,\n')).toBe(true);
  });

  it('testUnknownKeysSurviveARewrite', () => {
    const o = JSON.parse(encodeRunRecord(v2())) as Record<string, unknown>;
    o['x_future'] = { a: 1 };
    o['scheduler_state'] = 'COMPLETED';
    const record = parseRunRecord(JSON.stringify(o), runId);
    const text = encodeRunRecord(record);
    const rewritten = JSON.parse(text) as Record<string, unknown>;
    expect(rewritten['x_future']).toEqual({ a: 1 });
    expect(rewritten['scheduler_state']).toBe('COMPLETED');
    // Unknown keys come after the known ones.
    const keys = Object.keys(rewritten);
    expect(keys.slice(-2)).toEqual(['x_future', 'scheduler_state']);
  });

  it('testVersion1RecordReadsWithTheDocumentedDefaults', () => {
    const v1 = JSON.stringify({
      producer_id: 'train',
      script: 'scripts/train.py',
      exit_code: 2,
      timed_out: false,
      cancelled: false,
      timestamp: '2026-10-30T09:15:00Z',
      duration_ms: 2500,
      env_signature: {
        python_version: '3.12.4',
        interpreter_path: '/usr/bin/python3',
        deps_hash: '0123',
      },
    });
    const record = parseRunRecord(v1, runId);
    expect(readRunRecordVersion(v1)).toBe(1);
    expect(record.schema_version).toBe(2);
    expect(record.run_id).toBe(runId);
    expect(record.runner).toBe('built-in');
    expect(record.state).toBe(RunState.FAILED);
    expect(record.fingerprint_version).toBe(1);
    expect(record.exit_code).toBe(2);
    expect(record.started_at).toBe('2026-10-30T09:15:00Z');
    expect(record.ended_at).toBe('2026-10-30T09:15:02.500Z');
    expect(record.state_history).toEqual([{ state: 'failed', at: '2026-10-30T09:15:02.500Z' }]);
    expect(record.environment_identity).toEqual({
      kind: 'bare',
      identity: 'lock=0123;python=3.12.4',
    });
    expect(record.in_git).toBe(true);
    expect(record.produced_dirty).toBe(false);
    expect(record.patch_hash).toBeUndefined();
  });

  it('testVersion1RecordWithoutAnIdOrTimestampTakesBothFromTheFileName', () => {
    const record = parseRunRecord('{"producer_id":"train"}', 'train-2026-10-30T09-15-00-123-2');
    expect(record.run_id).toBe('train-2026-10-30T09-15-00-123-2');
    expect(record.timestamp).toBe('2026-10-30T09:15:00.123Z');
    expect(record.state).toBe(RunState.FINISHED);
    expect(record.exit_code).toBe(0);
    expect(record.environment_identity).toBeUndefined();
  });

  it('takes the time of an older run id without milliseconds', () => {
    expect(timeFromRunId('train-2026-10-30T09-15-00')).toBe('2026-10-30T09:15:00.000Z');
    expect(timeFromRunId('train-2026-10-30T09-15-00-123')).toBe('2026-10-30T09:15:00.123Z');
    expect(timeFromRunId('train')).toBeNull();
  });

  it('testStateOfAVersion1RecordFollowsCancelledThenTimeoutThenExitCode', () => {
    const state = (extra: Record<string, unknown>): string =>
      parseRunRecord(JSON.stringify({ producer_id: 'p', ...extra }), 'p-2026-10-30T09-15-00-123')
        .state;
    expect(state({ cancelled: true, exit_code: 1 })).toBe(RunState.CANCELLED);
    expect(state({ timed_out: true })).toBe(RunState.FAILED);
    expect(state({ exit_code: 1 })).toBe(RunState.FAILED);
    expect(state({ exit_code: 0 })).toBe(RunState.FINISHED);
  });

  it('testNullReadsLikeAnAbsentKey', () => {
    const record = parseRunRecord(
      '{"producer_id":"p","script":null,"exit_code":null,"timestamp":null,"tests":null}',
      'p-2026-10-30T09-15-00-123',
    );
    expect(record.script).toBeUndefined();
    expect(record.exit_code).toBe(0);
    expect(record.tests).toEqual([]);
  });

  it('testUnreadableRecordsAreRejectedWithAReason', () => {
    expect(reason('{"producer_id":"p","schema_version":3}')).toContain('schema_version');
    expect(reason('{"producer_id":"p","schema_version":"2"}')).toContain('schema_version');
    expect(reason('{"script":"s"}')).toContain('producer_id');
    expect(reason('{"producer_id":"p"}', null)).toContain('run_id');
    expect(reason('{"producer_id":"p"}', '')).toContain('run_id');
    expect(reason('[]')).toContain('JSON object');
    expect(reason('null')).toContain('JSON object');
    expect(reason('not json')).toContain('JSON');
    expect(reason('')).toContain('JSON');
    expect(
      reason(
        '{"schema_version":2,"producer_id":"p","runner":"built-in","state":"running","timestamp":null}',
      ),
    ).toContain('state_history');
    expect(
      reason(
        '{"schema_version":2,"producer_id":"p","runner":"built-in","state":"paused","state_history":[],"timestamp":null}',
      ),
    ).toContain('paused');
    expect(
      reason(
        '{"schema_version":2,"producer_id":"p","runner":"built-in","state_history":[],"timestamp":null}',
      ),
    ).toContain("'state'");
  });

  it('rejects a field of the wrong type', () => {
    for (const bad of [
      { exit_code: 'one', schema_version: 2 },
      { inputs: 'a.csv' },
      { artifacts: [{ id: 'a', kind: 'chart', path: 'p' }] },
      { in_git: 'yes' },
      { outputs_hash: { a: 1 } },
      { tests: [{ idea: 'i', version: '1' }] },
    ]) {
      const text = JSON.stringify({
        producer_id: 'p',
        runner: 'built-in',
        state: 'finished',
        state_history: [],
        timestamp: null,
        ...bad,
      });
      expect(reason(text)).toContain('wrong type');
    }
  });

  it('testExitCodeIsLeftOutWhileARunIsRunning', () => {
    const running: RunRecord = {
      schema_version: 2,
      producer_id: 'p',
      run_id: 'p-1',
      runner: 'built-in',
      state: 'running',
      state_history: [{ state: 'running', at: '2026-10-31T10:00:00.000Z' }],
      timestamp: null,
    };
    const text = encodeRunRecord(running);
    const o = JSON.parse(text) as Record<string, unknown>;
    expect('exit_code' in o).toBe(false);
    expect(o['state']).toBe('running');
    expect(parseRunRecord(text, 'p-1').exit_code).toBeUndefined();
  });

  it('keeps the key timestamp as null when it is absent', () => {
    const text = encodeRunRecord({
      schema_version: 2,
      producer_id: 'p',
      run_id: 'p-1',
      runner: 'built-in',
      state: 'queued',
      state_history: [],
      timestamp: null,
    });
    const o = JSON.parse(text) as Record<string, unknown>;
    expect(o['timestamp']).toBeNull();
    // After the known keys, as the Kotlin writer appends it.
    expect(Object.keys(o).at(-1)).toBe('timestamp');
    expect(parseRunRecord(text, 'p-1').timestamp).toBeUndefined();
  });

  it('derives the identity of a version 1 signature', () => {
    expect(identityFromSignature(null)).toBeNull();
    expect(identityFromSignature({})).toBeNull();
    expect(identityFromSignature({ python_version: '3.11' })).toEqual({
      kind: 'bare',
      identity: 'python=3.11',
    });
    expect(identityFromSignature({ deps_hash: 'h' })).toEqual({ kind: 'bare', identity: 'lock=h' });
  });

  it('reads the version of a file the way Kotlin does', () => {
    expect(readRunRecordVersion('{}')).toBe(1);
    expect(readRunRecordVersion('{"schema_version":null}')).toBe(1);
    expect(readRunRecordVersion('{"schema_version":2}')).toBe(2);
    expect(readRunRecordVersion('{"schema_version":"abc"}')).toBe(1);
    expect(readRunRecordVersion('[1]')).toBeUndefined();
    expect(readRunRecordVersion('nope')).toBeUndefined();
  });
});

describe('instants', () => {
  it('formats to the millisecond in UTC and parses the forms Kotlin reads', () => {
    expect(formatInstant(Date.UTC(2026, 9, 31, 12, 0, 0, 123))).toBe('2026-10-31T12:00:00.123Z');
    expect(parseInstant('2026-10-30T09:15:00Z')).toBe(Date.UTC(2026, 9, 30, 9, 15, 0));
    expect(parseInstant('2026-10-30T09:15:00')).toBe(Date.UTC(2026, 9, 30, 9, 15, 0));
    expect(parseInstant('2026-10-30T09:15')).toBe(Date.UTC(2026, 9, 30, 9, 15, 0));
    expect(parseInstant('2026-10-30T09:15:00.5+02:00')).toBe(Date.UTC(2026, 9, 30, 7, 15, 0, 500));
    expect(parseInstant('  2026-10-30T09:15:00.123456789Z ')).toBe(
      Date.UTC(2026, 9, 30, 9, 15, 0, 123),
    );
    expect(parseInstant('yesterday')).toBeNull();
    expect(parseInstant('2026-13-30T09:15:00Z')).toBeNull();
    expect(parseInstant('2026-02-30T09:15:00Z')).toBeNull();
  });
});

describe('RunRecords lifecycle', () => {
  const start = Date.parse('2026-10-31T10:00:00.000Z');
  const running = (): RunRecord => ({
    schema_version: 2,
    producer_id: 'p',
    run_id: 'p-1',
    runner: 'built-in',
    state: 'running',
    state_history: [{ state: 'running', at: formatInstant(start) }],
    timestamp: null,
    started_at: formatInstant(start),
  });
  const at = Date.parse('2026-10-31T10:00:01.000Z');
  const refused = (block: () => unknown): void => {
    expect(block).toThrow(RunRecordError);
  };

  it('testFinishingAppendsTheStateAndSetsTheEndAndTheDuration', () => {
    const done = transitionRunRecord(running(), 'finished', {
      at: Date.parse('2026-10-31T10:00:02.500Z'),
      exitCode: 0,
    });
    expect(done.state).toBe('finished');
    expect(done.state_history.map((e) => e.state)).toEqual(['running', 'finished']);
    expect(done.ended_at).toBe('2026-10-31T10:00:02.500Z');
    expect(done.duration_ms).toBe(2500);
    expect(done.exit_code).toBe(0);
  });

  it('does not change the record it is given', () => {
    const before = running();
    transitionRunRecord(before, 'finished', { at, exitCode: 0 });
    expect(before).toEqual(running());
  });

  it('keeps a duration that is already set', () => {
    const done = transitionRunRecord({ ...running(), duration_ms: 7 }, 'finished', {
      at,
      exitCode: 0,
    });
    expect(done.duration_ms).toBe(7);
  });

  it('testCancellingSetsTheFlagAndFailingNeedsAFailure', () => {
    const cancelled = transitionRunRecord(running(), 'cancelled', { at, exitCode: 143 });
    expect(cancelled.cancelled).toBe(true);
    expect(cancelled.state).toBe('cancelled');
    expect(
      transitionRunRecord(running(), 'failed', { at, exitCode: 0, timedOut: true }).state,
    ).toBe('failed');
    expect(
      transitionRunRecord(running(), 'failed', { at, exitCode: null }).exit_code,
    ).toBeUndefined();
    refused(() => transitionRunRecord(running(), 'failed', { at, exitCode: 0 }));
    refused(() => transitionRunRecord(running(), 'finished', { at, exitCode: 1 }));
    refused(() => transitionRunRecord(running(), 'finished', { at, exitCode: 0, timedOut: true }));
    refused(() => transitionRunRecord(running(), 'finished', { at, exitCode: 0, cancelled: true }));
  });

  it('testTheLifecycleTableIsEnforced', () => {
    const done = transitionRunRecord(running(), 'finished', { at, exitCode: 0 });
    refused(() => transitionRunRecord(done, 'running', { at }));
    refused(() => transitionRunRecord(done, 'finished', { at }));
    refused(() => transitionRunRecord(running(), 'running', { at }));
    refused(() => transitionRunRecord(running(), 'paused', { at }));
    const lost = transitionRunRecord(running(), 'lost', { at });
    expect(transitionRunRecord(lost, 'finished', { at, exitCode: 0 }).state).toBe('finished');
  });

  it('allows exactly the moves of the table, over all 36 pairs', () => {
    const allowed: Record<string, string[]> = {
      queued: ['running', 'failed', 'cancelled', 'lost'],
      running: ['finished', 'failed', 'cancelled', 'lost'],
      lost: ['finished', 'failed', 'cancelled'],
      finished: [],
      failed: [],
      cancelled: [],
    };
    for (const from of RunState.ALL) {
      for (const to of RunState.ALL) {
        const base = { ...running(), state: from };
        const options = { at, exitCode: to === 'failed' ? 2 : 0 };
        if (allowed[from]?.includes(to)) {
          expect(transitionRunRecord(base, to, options).state, `${from} to ${to}`).toBe(to);
        } else {
          expect(() => transitionRunRecord(base, to, options), `${from} to ${to}`).toThrow(
            `a run in state '${from}' cannot move to '${to}'`,
          );
        }
      }
    }
  });
});

describe('RunRecords on disk', () => {
  const projects = useTempProjects();

  it('replaces a claimed empty file and leaves no temporary file', async () => {
    const project = await projects.create();
    const fs = new NodeFileSystem();
    const file = path.join(project.dir, `${runId}.json`);
    await writeFile(file, '');
    await fs.writeFileAtomic(file, encodeRunRecord(v2()));
    expect(parseRunRecord(await fs.readText(file), runId)).toEqual(v2());
    expect(await readdir(project.dir)).toEqual([`${runId}.json`]);
  });

  it('a failed write leaves the old file and no temporary file', async () => {
    const fs = new InMemoryFileSystem();
    await fs.mkdir('/p');
    await fs.writeFile('/p/kept.json', 'old');
    fs.failNext('rename');
    await expect(fs.writeFileAtomic('/p/kept.json', 'new')).rejects.toThrow();
    expect(await fs.readText('/p/kept.json')).toBe('old');
    expect((await fs.readDir('/p')).map((e) => e.name)).toEqual(['kept.json']);
  });

  it('never writes where a folder with content is in the way', async () => {
    const project = await projects.create();
    const fs = new NodeFileSystem();
    const blocked = path.join(project.dir, 'blocked.json');
    await mkdir(blocked);
    await writeFile(path.join(blocked, 'keep'), 'k');
    await expect(fs.writeFileAtomic(blocked, '{}')).rejects.toThrow();
    expect(await readdir(project.dir)).toEqual(['blocked.json']);
  });
});
