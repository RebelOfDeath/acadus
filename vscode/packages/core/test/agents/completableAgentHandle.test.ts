import { describe, expect, it } from 'vitest';
import { CancellationTokenSource } from '../../src/contracts';
import type { AgentEvent } from '../../src/model/agents';
import { CompletableAgentHandle } from '../../src/agents';

describe('CompletableAgentHandle (AGT-04)', () => {
  it('testListenersSeeEventsFromBeforeTheyWereAdded', () => {
    const handle = new CompletableAgentHandle('j');
    handle.emit({ type: 'text', text: 'early' });
    const seen: AgentEvent[] = [];
    handle.addListener((event) => seen.push(event));
    handle.emit({ type: 'tool-call', tool: 'Read', detail: '' });
    expect(seen).toEqual([
      { type: 'text', text: 'early' },
      { type: 'tool-call', tool: 'Read', detail: '' },
    ]);
  });

  it('a disposed listener sees no more events, and a throwing listener does not stop the others', () => {
    const handle = new CompletableAgentHandle('j');
    const a: AgentEvent[] = [];
    const b: AgentEvent[] = [];
    handle.addListener(() => {
      throw new Error('bad listener');
    });
    const subscription = handle.addListener((event) => a.push(event));
    handle.addListener((event) => b.push(event));
    handle.emit({ type: 'text', text: '1' });
    subscription.dispose();
    handle.emit({ type: 'text', text: '2' });
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(2);
  });

  it('cancel is idempotent, runs the hook once, and is safe after the job ended', async () => {
    const handle = new CompletableAgentHandle('j');
    let runs = 0;
    handle.onCancel(() => runs++);
    handle.cancel();
    handle.cancel();
    expect(runs).toBe(1);
    handle.complete({ status: 'failed', text: '', error: 'stopped' });
    handle.cancel();
    expect(runs).toBe(1);
    expect((await handle.wait({ timeoutMs: 1000 })).status).toBe('cancelled');
  });

  it('a hook set after a cancel runs at once', () => {
    const handle = new CompletableAgentHandle('j');
    handle.cancel();
    let ran = false;
    handle.onCancel(() => (ran = true));
    expect(ran).toBe(true);
  });

  it('a throwing cancel hook does not break cancel', () => {
    const handle = new CompletableAgentHandle('j');
    handle.onCancel(() => {
      throw new Error('hook failed');
    });
    expect(() => handle.cancel()).not.toThrow();
  });

  it('only the first complete counts', async () => {
    const handle = new CompletableAgentHandle('j');
    handle.complete({ status: 'succeeded', text: 'one' });
    handle.complete({ status: 'failed', text: 'two' });
    expect((await handle.wait()).text).toBe('one');
  });

  it('testCancelOnTheHandleBeforeAwaitIsCancelled', async () => {
    const handle = new CompletableAgentHandle('j');
    handle.onCancel(() => handle.complete({ status: 'failed', text: '', error: 'stopped' }));
    handle.cancel();
    handle.cancel();
    const result = await handle.wait({ timeoutMs: 1000 });
    expect(result.status).toBe('cancelled');
    expect(result.error).toBe('The agent job was cancelled.');
  });

  it('AGT-04: a 1 s timeout returns timed_out with "within 1 seconds" and the hook ran once', async () => {
    const handle = new CompletableAgentHandle('j');
    let hookRuns = 0;
    handle.onCancel(() => {
      hookRuns++;
      handle.complete({ status: 'failed', text: '', error: 'stopped' });
    });
    const started = Date.now();
    const result = await handle.wait({ timeoutMs: 1000 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
    expect(result.status).toBe('timed_out');
    expect(result.error).toBe('The agent did not finish within 1 seconds.');
    expect(hookRuns).toBe(1);
  });

  it('AGT-04: cancelling the token returns cancelled and runs the hook once', async () => {
    const handle = new CompletableAgentHandle('j');
    let hookRuns = 0;
    handle.onCancel(() => {
      hookRuns++;
      handle.complete({ status: 'failed', text: '' });
    });
    const source = new CancellationTokenSource();
    const waiting = handle.wait({ token: source.token });
    source.cancel();
    expect((await waiting).status).toBe('cancelled');
    expect(hookRuns).toBe(1);
  });

  it('AGT-04: a job that completes succeeded while cancel is requested keeps succeeded', async () => {
    const handle = new CompletableAgentHandle('j');
    handle.onCancel(() => handle.complete({ status: 'succeeded', text: 'finished' }));
    const result = await handle.wait({ timeoutMs: 10 });
    expect(result.status).toBe('succeeded');
  });

  it('an engine that ignores the cancel is given up on after the grace period', async () => {
    const handle = new CompletableAgentHandle('j', { graceMs: 30 });
    const result = await handle.wait({ timeoutMs: 10 });
    expect(result.status).toBe('timed_out');
    expect(result.error).toContain('did not finish');
  });

  it('a result that arrives after the grace period is ignored by that wait', async () => {
    const handle = new CompletableAgentHandle('j', { graceMs: 10 });
    const result = await handle.wait({ timeoutMs: 5 });
    handle.complete({ status: 'succeeded', text: 'late' });
    expect(result.status).toBe('timed_out');
    expect((await handle.wait()).text).toBe('late');
  });

  it('a timeout of zero stops at once unless the job already finished', async () => {
    const done = new CompletableAgentHandle('a');
    done.complete({ status: 'succeeded', text: 'x' });
    expect((await done.wait({ timeoutMs: 0 })).status).toBe('succeeded');
    const open = new CompletableAgentHandle('b', { graceMs: 10 });
    expect((await open.wait({ timeoutMs: 0 })).status).toBe('timed_out');
  });

  it('no timeout and no token waits for the result', async () => {
    const handle = new CompletableAgentHandle('j');
    setTimeout(() => handle.complete({ status: 'succeeded', text: 'later' }), 20);
    expect((await handle.wait()).text).toBe('later');
  });

  it('when the timeout and the token both fire, the first stop decides', async () => {
    const handle = new CompletableAgentHandle('j', { graceMs: 20 });
    const source = new CancellationTokenSource();
    const waiting = handle.wait({ token: source.token, timeoutMs: 5 });
    setTimeout(() => source.cancel(), 8);
    expect((await waiting).status).toBe('timed_out');
  });

  it('two waits on one handle both get the result', async () => {
    const handle = new CompletableAgentHandle('j');
    const a = handle.wait();
    const b = handle.wait();
    handle.complete({ status: 'succeeded', text: 'same' });
    expect((await a).text).toBe('same');
    expect((await b).text).toBe('same');
  });

  it('the token listener is removed once the wait ended', async () => {
    const handle = new CompletableAgentHandle('j');
    handle.complete({ status: 'succeeded', text: 'x' });
    const source = new CancellationTokenSource();
    await handle.wait({ token: source.token });
    source.cancel();
    expect(handle.isCancelRequested).toBe(false);
  });
});
