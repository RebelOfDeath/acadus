import { describe, expect, it } from 'vitest';
import { FakeProcessRunner } from '@acadus/core/testing';
import { processSucceeded } from '@acadus/core';
import {
  TrustedProcessRunner,
  UNTRUSTED_MESSAGE,
} from '../../../src/platform/TrustedProcessRunner';

function create(initiallyTrusted: boolean) {
  const inner = new FakeProcessRunner();
  inner.provide('tool', '/bin/tool');
  const state = { trusted: initiallyTrusted };
  return { inner, state, runner: new TrustedProcessRunner(inner, () => state.trusted) };
}

describe('TrustedProcessRunner', () => {
  it('passes everything to the inner runner while the workspace is trusted', async () => {
    const { inner, runner } = create(true);
    inner.when(['echo', 'hi'], { stdout: 'hi\n' });
    const result = await runner.run({ argv: ['echo', 'hi'] });
    expect(processSucceeded(result)).toBe(true);
    expect(result.stdout).toBe('hi\n');
    expect(await runner.findExecutable('tool')).toBe('/bin/tool');
  });

  it('starts nothing while it is untrusted: a start error with EPERM, and the inner runner never sees the spec', async () => {
    const { inner, runner } = create(false);
    const result = await runner.run({ argv: ['echo', 'hi'] });
    expect(result.startError).toEqual({ code: 'EPERM', message: UNTRUSTED_MESSAGE });
    expect(result.exitCode).toBeNull();
    expect(processSucceeded(result)).toBe(false);
    expect(inner.calls).toEqual([]);
    const spawned = runner.spawn({ argv: ['echo'] });
    expect(spawned.pid).toBeUndefined();
    expect((await spawned.result).startError?.code).toBe('EPERM');
    spawned.write('x');
    spawned.closeStdin();
    spawned.kill();
    expect(inner.calls).toEqual([]);
  });

  it('follows a change of trust and still looks for executables while untrusted', async () => {
    const { runner, state, inner } = create(false);
    expect(await runner.findExecutable('tool')).toBe('/bin/tool');
    inner.when(['x'], { stdout: '' });
    state.trusted = true;
    expect((await runner.run({ argv: ['x'] })).startError).toBeUndefined();
  });

  it('says what to do in the message', () => {
    expect(UNTRUSTED_MESSAGE).toMatch(/Trust the workspace/);
    expect(UNTRUSTED_MESSAGE).not.toMatch(/[\u2013\u2014]/);
  });
});
