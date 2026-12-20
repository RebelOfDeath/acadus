import { describe, expect, it, vi } from 'vitest';
import { CancelledError, CancellationTokenSource } from '../../src/contracts';
import { ManualClock, RecordingEventBus, RecordingLogger } from '../../src/testing';

describe('RecordingEventBus', () => {
  it('records every event with its payload, oldest first, and still delivers', () => {
    const bus = new RecordingEventBus();
    const listener = vi.fn();
    bus.on('stalenessUpdated', listener);
    bus.emit('graphRebuilt');
    bus.emit('stalenessUpdated', { statuses: [{ artifactId: 'a', reason: 'INPUT_CHANGED' }] });
    expect(bus.names).toEqual(['graphRebuilt', 'stalenessUpdated']);
    expect(bus.payloadsOf('stalenessUpdated')[0]?.statuses[0]?.artifactId).toBe('a');
    expect(listener).toHaveBeenCalledTimes(1);
    bus.clear();
    expect(bus.recorded).toEqual([]);
  });
});

describe('RecordingLogger', () => {
  it('keeps messages by level', () => {
    const log = new RecordingLogger();
    log.info('hello', 1);
    log.error(new Error('bad'));
    log.warn('careful');
    expect(log.messages('info')).toEqual(['hello']);
    expect(log.messages('error')).toEqual(['bad']);
    expect(log.entries[0]?.args).toEqual([1]);
  });
});

describe('ManualClock', () => {
  it('moves only when advanced and keeps wall and monotonic time in step', async () => {
    const clock = new ManualClock(1000);
    expect(clock.now()).toBe(1000);
    await clock.advance(250);
    expect(clock.now()).toBe(1250);
    expect(clock.monotonic()).toBe(250);
  });

  it('runs timers in time order, with the clock set to each timer time', async () => {
    const clock = new ManualClock(0);
    const seen: [string, number][] = [];
    clock.setTimer(() => seen.push(['b', clock.now()]), 200);
    clock.setTimer(() => seen.push(['a', clock.now()]), 100);
    clock.setTimer(() => seen.push(['late', clock.now()]), 1000);
    await clock.advance(500);
    expect(seen).toEqual([
      ['a', 100],
      ['b', 200],
    ]);
    expect(clock.pendingTimers).toBe(1);
  });

  it('runs timers created by a timer that fall inside the window', async () => {
    const clock = new ManualClock(0);
    const seen: number[] = [];
    clock.setTimer(() => {
      seen.push(clock.now());
      clock.setTimer(() => seen.push(clock.now()), 50);
    }, 100);
    await clock.advance(200);
    expect(seen).toEqual([100, 150]);
  });

  it('resolves sleeps when due, and a disposed timer never runs', async () => {
    const clock = new ManualClock(0);
    const done = vi.fn();
    void clock.sleep(100).then(done);
    const skipped = vi.fn();
    clock.setTimer(skipped, 50).dispose();
    await clock.advance(99);
    expect(done).not.toHaveBeenCalled();
    await clock.advance(1);
    expect(done).toHaveBeenCalled();
    expect(skipped).not.toHaveBeenCalled();
  });

  it('rejects a cancelled sleep and leaves no timer', async () => {
    const clock = new ManualClock(0);
    const source = new CancellationTokenSource();
    const sleeping = clock.sleep(1000, source.token);
    source.cancel();
    await expect(sleeping).rejects.toBeInstanceOf(CancelledError);
    expect(clock.pendingTimers).toBe(0);
    source.cancel();
    await expect(clock.sleep(5, source.token)).rejects.toBeInstanceOf(CancelledError);
  });

  it('lets the wall clock jump without firing timers', async () => {
    const clock = new ManualClock(0);
    const ran = vi.fn();
    clock.setTimer(ran, 10);
    clock.setWallClock(10_000_000);
    expect(clock.now()).toBe(10_000_000);
    expect(ran).not.toHaveBeenCalled();
  });

  it('supports a back-off loop driven by advance', async () => {
    const clock = new ManualClock(0);
    const polls: number[] = [];
    const loop = (async () => {
      for (const wait of [100, 200, 400]) {
        await clock.sleep(wait);
        polls.push(clock.now());
      }
    })();
    for (let i = 0; i < 10; i++) await clock.advance(100);
    await loop;
    expect(polls).toEqual([100, 300, 700]);
  });
});
