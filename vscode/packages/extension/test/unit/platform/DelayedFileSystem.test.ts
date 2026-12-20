import { describe, expect, it } from 'vitest';
import { InMemoryFileSystem } from '@acadus/core/testing';
import {
  delayFirstStats,
  maybeSlowed,
  SCAN_DELAY_ENV,
} from '../../../src/platform/DelayedFileSystem';

describe('delayFirstStats', () => {
  it('delays the first stat calls and then passes through', async () => {
    const fs = new InMemoryFileSystem({ '/p/a.txt': 'x' });
    const slow = delayFirstStats(fs, 60, 2);
    const timed = async () => {
      const started = performance.now();
      const stat = await slow.stat('/p/a.txt');
      return { ms: performance.now() - started, type: stat?.type };
    };
    const first = await timed();
    const second = await timed();
    const third = await timed();
    expect(first.ms).toBeGreaterThanOrEqual(50);
    expect(second.ms).toBeGreaterThanOrEqual(50);
    expect(third.ms).toBeLessThan(40);
    expect(third.type).toBe('file');
  });

  it('leaves the other methods alone and bound to the file system', async () => {
    const fs = new InMemoryFileSystem({ '/p/a.txt': 'hello' });
    const slow = delayFirstStats(fs, 1);
    expect(await slow.readText('/p/a.txt')).toBe('hello');
    await slow.writeFile('/p/b.txt', 'b');
    expect(await fs.readText('/p/b.txt')).toBe('b');
  });
});

describe('maybeSlowed', () => {
  const fs = new InMemoryFileSystem();
  it('returns the file system itself without the variable or with a bad value', () => {
    expect(maybeSlowed(fs, {})).toBe(fs);
    expect(maybeSlowed(fs, { [SCAN_DELAY_ENV]: 'soon' })).toBe(fs);
    expect(maybeSlowed(fs, { [SCAN_DELAY_ENV]: '0' })).toBe(fs);
    expect(maybeSlowed(fs, { [SCAN_DELAY_ENV]: '-5' })).toBe(fs);
  });
  it('wraps it for a positive number of milliseconds', () => {
    expect(maybeSlowed(fs, { [SCAN_DELAY_ENV]: '250' })).not.toBe(fs);
  });
});
