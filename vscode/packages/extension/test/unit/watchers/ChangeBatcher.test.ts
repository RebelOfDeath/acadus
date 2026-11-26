import { describe, expect, it } from 'vitest';
import { ManualClock } from '@acadus/core/testing';
import {
  CHANGE_DEBOUNCE_MS,
  ChangeBatcher,
  type ChangeBatch,
} from '../../../src/platform/watchers/ChangeBatcher';

function create() {
  const clock = new ManualClock();
  const batches: ChangeBatch[] = [];
  const batcher = new ChangeBatcher(clock, (batch) => batches.push(batch));
  return { clock, batches, batcher };
}

describe('ChangeBatcher', () => {
  it('delivers one sorted batch without repeats 300 ms after the last event', async () => {
    const { clock, batches, batcher } = create();
    expect(CHANGE_DEBOUNCE_MS).toBe(300);
    batcher.add('b.py');
    await clock.advance(200);
    batcher.add('a.py');
    batcher.add('b.py');
    await clock.advance(299);
    expect(batches).toEqual([]);
    await clock.advance(1);
    expect(batches).toEqual([
      { paths: ['a.py', 'b.py'], manifestChanged: false, projectConfigChanged: false },
    ]);
  });

  it('coalesces ten touches of one file within 200 ms into one batch', async () => {
    const { clock, batches, batcher } = create();
    for (let i = 0; i < 10; i += 1) {
      batcher.add('results/data.csv');
      await clock.advance(20);
    }
    await clock.advance(300);
    expect(batches.map((b) => b.paths)).toEqual([['results/data.csv']]);
  });

  it('starts a new batch for events after a delivery', async () => {
    const { clock, batches, batcher } = create();
    batcher.add('a.py');
    await clock.advance(300);
    batcher.add('b.py');
    await clock.advance(300);
    expect(batches.map((b) => b.paths)).toEqual([['a.py'], ['b.py']]);
  });

  it('flags the manifest and the project config, and keeps them in the paths', async () => {
    const { clock, batches, batcher } = create();
    batcher.add('.acadus/manifest.yaml');
    batcher.add('.acadus/acadus.conf');
    batcher.add('x.py');
    await clock.advance(300);
    expect(batches[0]).toEqual({
      paths: ['.acadus/acadus.conf', '.acadus/manifest.yaml', 'x.py'],
      manifestChanged: true,
      projectConfigChanged: true,
    });
  });

  it('never queues ignored paths, so a batch of only ignored events is not delivered', async () => {
    const { clock, batches, batcher } = create();
    batcher.add('.acadus/runs/r.json');
    batcher.add('node_modules/x/y.js');
    batcher.add('.acadus/graph.json');
    await clock.advance(1000);
    expect(batches).toEqual([]);
    expect(clock.pendingTimers).toBe(0);
  });

  it('flushes pending changes at once and cancels the timer', async () => {
    const { clock, batches, batcher } = create();
    batcher.add('a.py');
    batcher.flush();
    expect(batches.map((b) => b.paths)).toEqual([['a.py']]);
    expect(clock.pendingTimers).toBe(0);
    batcher.flush();
    expect(batches).toHaveLength(1);
  });

  it('ignores events after dispose and leaves no timer behind', async () => {
    const { clock, batches, batcher } = create();
    batcher.add('a.py');
    batcher.dispose();
    batcher.add('b.py');
    await clock.advance(1000);
    expect(batches).toEqual([]);
    expect(clock.pendingTimers).toBe(0);
  });

  it('uses the extra ignored folders given at construction', async () => {
    const clock = new ManualClock();
    const batches: ChangeBatch[] = [];
    const batcher = new ChangeBatcher(clock, (b) => batches.push(b), {
      extraIgnoredFolders: () => new Set(['build']),
      debounceMs: 50,
    });
    batcher.add('build/a.txt');
    batcher.add('src/a.txt');
    await clock.advance(50);
    expect(batches.map((b) => b.paths)).toEqual([['src/a.txt']]);
  });
});
