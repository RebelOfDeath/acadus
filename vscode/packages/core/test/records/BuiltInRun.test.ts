import { describe, expect, it } from 'vitest';
import type { Producer } from '../../src/model/provenance';
import { sha256Hash } from '../../src/node';
import {
  encodeRunRecord,
  envSignatureOf,
  finishedRecord,
  interruptedRecord,
  outcomeState,
  parseRunRecord,
  registerRecordServices,
  RunRecordStoreKey,
  runningRecord,
} from '../../src/records';
import type { RunFingerprint } from '../../src/runformat';
import { createTestWorkspace } from '../../src/testing';

const started = Date.parse('2026-10-31T10:00:00.001Z');
const environment = { kind: 'bare', identity: 'lock=sha256:abc;python=3.12.4' };
const producer: Producer = {
  id: 'train',
  script: 'scripts/train.py',
  interpreter: 'project',
  inputs: ['data/raw.csv'],
  artifacts: [{ id: 'fig', kind: 'figure', path: 'out/fig.png' }],
  args: ['--epochs', '3'],
  env: {},
  tests: [{ idea: 'idea-x-k3x5q2', version: 2 }],
};
const fingerprint: RunFingerprint = {
  inputsHash: `sha256:${'a'.repeat(64)}`,
  outputsHash: { fig: `sha256:${'b'.repeat(64)}` },
  commit: '0123456789abcdef0123456789abcdef01234567',
  producedAt: '2026-10-31T10:00:02.000Z',
  dirty: true,
  inGit: true,
  repoRoot: 'tools/inner',
  patchHash: `sha256:${'e'.repeat(64)}`,
};

function running() {
  return runningRecord({
    producer,
    runId: 'train-2026-10-31T10-00-00-001',
    startedAt: started,
    environment,
    command: ['python3', '/p/scripts/train.py', '--epochs', '3'],
    cwd: '/p',
    hostName: 'laptop',
  });
}

describe('built-in run records (RUN-08)', () => {
  it('testRecordSaysRunningWhileTheCommandIsStillGoing', () => {
    const record = running();
    expect(record.state).toBe('running');
    expect(record.exit_code).toBeUndefined();
    expect(record.state_history).toEqual([{ state: 'running', at: '2026-10-31T10:00:00.001Z' }]);
    expect(record.started_at).toBe(record.timestamp);
    expect(record.tests).toEqual(producer.tests);
    expect(record.environment_identity).toEqual(environment);
    expect(record.env_signature).toEqual({ python_version: '3.12.4', deps_hash: 'sha256:abc' });
    expect(record.fingerprint_version).toBe(2);
    expect(record.runner).toBe('built-in');
    const text = encodeRunRecord(record);
    expect('exit_code' in (JSON.parse(text) as object)).toBe(false);
    expect(parseRunRecord(text, record.run_id).state).toBe('running');
  });

  it('testFinishedRunWritesAVersion2RecordWithEveryField', () => {
    // Bytes that a text round trip would change: a CRLF, a lone CR, and an invalid UTF-8 byte.
    const stdout = Uint8Array.from([0x61, 0x0d, 0x0a, 0x62, 0x0d, 0xff]);
    const done = finishedRecord(running(), {
      exitCode: 0,
      timedOut: false,
      cancelled: false,
      endedAt: started + 1200,
      stdout,
      stderr: new Uint8Array(),
      fingerprint,
    });
    expect(done.state).toBe('finished');
    expect(done.state_history.map((e) => e.state)).toEqual(['running', 'finished']);
    expect(done.exit_code).toBe(0);
    expect(done.started_at).toBe(done.timestamp);
    expect(done.ended_at).toBe(done.state_history.at(-1)?.at);
    expect(done.duration_ms).toBe(1200);
    expect(done.stdout_file).toBe(`${done.run_id}.out`);
    expect(done.stdout_hash).toBe(sha256Hash(stdout));
    // An empty stream has the hash of no bytes and no file.
    expect(done.stderr_file).toBeUndefined();
    expect(done.stderr_hash).toBe(sha256Hash(new Uint8Array()));
    expect(done.inputs_hash).toBe(fingerprint.inputsHash);
    expect(done.outputs_hash).toEqual(fingerprint.outputsHash);
    expect(done.produced_at_commit).toBe(fingerprint.commit);
    expect(done.produced_at).toBe(fingerprint.producedAt);
    expect(done.produced_dirty).toBe(true);
    expect(done.in_git).toBe(true);
    expect(done.repo_root).toBe('tools/inner');
    expect(done.patch_hash).toBe(fingerprint.patchHash);
    expect(done.env_signature?.interpreter_path).toBeUndefined();
    expect(parseRunRecord(encodeRunRecord(done), done.run_id)).toEqual(done);
  });

  it('testFailedRunKeepsItsExitCodeAndIsFailed', () => {
    const stderr = new TextEncoder().encode('bad');
    const done = finishedRecord(running(), {
      exitCode: 3,
      timedOut: false,
      cancelled: false,
      endedAt: started + 10,
      stdout: new Uint8Array(),
      stderr,
      fingerprint: null,
    });
    expect(done.state).toBe('failed');
    expect(done.exit_code).toBe(3);
    expect(done.state_history.map((e) => e.state)).toEqual(['running', 'failed']);
    expect(done.stderr_file).toBe(`${done.run_id}.err`);
    expect(done.stderr_hash).toBe(sha256Hash('bad'));
    // No fingerprint: no inputs hash, so the record cannot be exported.
    expect(done.inputs_hash).toBeUndefined();
    expect(done.outputs_hash).toEqual({});
    expect(done.produced_dirty).toBe(false);
    expect(done.in_git).toBe(true);
  });

  it('testTimeoutIsReportedAsTimeoutAndRecorded: a timeout is failed even with exit code 0', () => {
    const outcome = { exitCode: 0, timedOut: true, cancelled: false } as const;
    expect(outcomeState(outcome)).toBe('failed');
    const done = finishedRecord(running(), {
      ...outcome,
      endedAt: started + 5000,
      stdout: new Uint8Array(),
      stderr: new Uint8Array(),
      fingerprint: null,
    });
    expect(done.state).toBe('failed');
    expect(done.timed_out).toBe(true);
  });

  it('testCancellationIsReportedAsCancelled: cancelled wins over a nonzero exit code', () => {
    const done = finishedRecord(running(), {
      exitCode: 143,
      timedOut: false,
      cancelled: true,
      endedAt: started + 50,
      stdout: new Uint8Array(),
      stderr: new Uint8Array(),
      fingerprint: null,
    });
    expect(done.state).toBe('cancelled');
    expect(done.cancelled).toBe(true);
    expect(outcomeState({ exitCode: 143, timedOut: true, cancelled: true })).toBe('cancelled');
    expect(outcomeState({ exitCode: 1, timedOut: false, cancelled: false })).toBe('failed');
    expect(outcomeState({ exitCode: 0, timedOut: false, cancelled: false })).toBe('finished');
  });

  it('testCommandThatCannotStartLeavesAFailedRecordWithoutAnExitCode', () => {
    const done = interruptedRecord(running(), 'failed', started + 5);
    expect(done.state).toBe('failed');
    expect(done.exit_code).toBeUndefined();
    expect(done.state_history.map((e) => e.state)).toEqual(['running', 'failed']);
    expect(done.duration_ms).toBe(5);
    const cancelled = interruptedRecord(running(), 'cancelled', started + 5);
    expect(cancelled.state).toBe('cancelled');
    expect(cancelled.cancelled).toBe(true);
    expect(cancelled.exit_code).toBeUndefined();
  });

  it('derives the version 1 signature from the identity', () => {
    expect(envSignatureOf({ kind: 'bare', identity: 'python=unknown' })).toEqual({});
    expect(envSignatureOf({ kind: 'bare', identity: 'python=3.11.9' })).toEqual({
      python_version: '3.11.9',
    });
    expect(envSignatureOf({ kind: 'bare', identity: 'lock=sha256:x;python=3.11.9' })).toEqual({
      python_version: '3.11.9',
      deps_hash: 'sha256:x',
    });
    expect(envSignatureOf({ kind: 'docker', identity: 'image=sha256:ab' })).toEqual({});
  });

  it('testReservedRunNameHoldsTheIdAndNoEmptyPlaceholderSurvivesARun', async () => {
    const { workspace, platform } = createTestWorkspace({
      registrations: [registerRecordServices],
    });
    const store = workspace.get(RunRecordStoreKey);
    const id = await store.claimRunId('train', started);
    // The claim is the empty file itself.
    expect(await platform.fs.readText(`${workspace.root}/.acadus/runs/${id}.json`)).toBe('');
    // A run that died before its first write releases it; a written record is kept.
    await store.releaseClaim(id);
    expect(await platform.fs.stat(`${workspace.root}/.acadus/runs/${id}.json`)).toBeUndefined();
    const kept = await store.claimRunId('train', started);
    await store.write(kept, running());
    await store.releaseClaim(kept);
    expect((await store.read(kept))?.state).toBe('running');
    await store.releaseClaim('never-claimed');
  });
});
