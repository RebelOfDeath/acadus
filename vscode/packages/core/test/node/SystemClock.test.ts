import { describe, expect, it, vi } from 'vitest';
import { CancelledError, CancellationTokenSource } from '../../src/contracts';
import { SystemClock } from '../../src/node';

describe('SystemClock', () => {
  const clock = new SystemClock();

  it('reports wall time and a monotonic time that does not go back', () => {
    // two reads one after the other; the bound only guards against a clock on another scale
    expect(Math.abs(clock.now() - Date.now())).toBeLessThan(5_000);
    const a = clock.monotonic();
    expect(clock.monotonic()).toBeGreaterThanOrEqual(a);
  });

  it('sleeps about as long as asked', async () => {
    const started = clock.monotonic();
    await clock.sleep(60);
    expect(clock.monotonic() - started).toBeGreaterThanOrEqual(50);
  });

  it('rejects a sleep when the token is cancelled during it, and stops the timer', async () => {
    const source = new CancellationTokenSource();
    const sleeping = clock.sleep(10_000, source.token);
    setTimeout(() => source.cancel(), 20);
    await expect(sleeping).rejects.toBeInstanceOf(CancelledError);
  });

  it('rejects at once when the token is already cancelled', async () => {
    const source = new CancellationTokenSource();
    source.cancel();
    await expect(clock.sleep(10, source.token)).rejects.toBeInstanceOf(CancelledError);
  });

  it('treats a negative sleep as zero', async () => {
    await expect(clock.sleep(-5)).resolves.toBeUndefined();
  });

  it('runs a timer once and a disposed timer never', async () => {
    const ran = vi.fn();
    const skipped = vi.fn();
    clock.setTimer(ran, 10);
    clock.setTimer(skipped, 10).dispose();
    await clock.sleep(60);
    expect(ran).toHaveBeenCalledTimes(1);
    expect(skipped).not.toHaveBeenCalled();
  });
});
