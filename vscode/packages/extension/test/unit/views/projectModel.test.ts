import { describe, expect, it } from 'vitest';
import { REFRESH_DELAY_MS } from '../../../src/views/ProjectModel';
import { artifact, producer } from './fixtures';
import { settle, testProject } from './harness';

describe('ProjectModel', () => {
  it('starts from the last known state without computing anything', () => {
    const project = testProject({
      graph: {
        producers: [producer('p', { artifacts: [artifact('a')] })],
        bindings: [],
        fingerprints: {},
      },
      stale: [{ artifactId: 'a', reason: 'INPUT_CHANGED' }],
    });
    expect(project.model.snapshot).toMatchObject({ live: false, name: 'project' });
    expect(project.model.snapshot.stale).toHaveLength(1);
    expect(project.staleCalls.count).toBe(0);
    expect(project.model.snapshot.facts.pdfCurrent).toBeUndefined();
  });

  it('computes once for a burst of events within the delay', async () => {
    const project = testProject();
    const bus = project.test.platform.events;
    for (let i = 0; i < 10; i++) {
      bus.emit('graphRebuilt');
      bus.emit('stalenessUpdated', { statuses: [] });
      bus.emit('pdfStateChanged');
      await project.test.platform.clock.advance(10);
    }
    expect(project.staleCalls.count).toBe(0);
    await project.test.platform.clock.advance(REFRESH_DELAY_MS);
    await settle();
    expect(project.staleCalls.count).toBe(1);
    expect(project.model.snapshot.live).toBe(true);
    expect(project.model.computations).toBe(1);
  });

  it('answers each of the five events and no other', async () => {
    const project = testProject();
    const bus = project.test.platform.events;
    for (const name of [
      'graphRebuilt',
      'propagationCompleted',
      'pdfStateChanged',
      'knowledgeBaseChanged',
    ] as const) {
      bus.emit(name);
      await project.test.platform.clock.advance(REFRESH_DELAY_MS);
      await settle();
    }
    bus.emit('stalenessUpdated', { statuses: [] });
    await project.test.platform.clock.advance(REFRESH_DELAY_MS);
    await settle();
    expect(project.staleCalls.count).toBe(5);
    bus.emit('runsChanged');
    bus.emit('filesChanged', { paths: ['a.py'] });
    await project.test.platform.clock.advance(REFRESH_DELAY_MS * 2);
    await settle();
    expect(project.staleCalls.count).toBe(5);
  });

  it('tells listeners the new snapshot, with the staleness and facts', async () => {
    const project = testProject({
      ports: {
        facts: {
          pdfCurrent: () => Promise.resolve(false),
          knowledgeBase: () => Promise.resolve({ present: true, papers: 3, openProposals: 1 }),
          templateName: (id) => id,
        },
      },
    });
    const seen: unknown[] = [];
    project.model.onDidChange((s) => seen.push(s));
    project.state.stale = [{ artifactId: 'x', reason: 'OUTPUT_MISSING' }];
    await project.model.refreshNow();
    expect(seen).toHaveLength(1);
    expect(project.model.snapshot.stale).toEqual([{ artifactId: 'x', reason: 'OUTPUT_MISSING' }]);
    expect(project.model.snapshot.facts).toEqual({
      pdfCurrent: false,
      knowledgeBase: { present: true, papers: 3, openProposals: 1 },
    });
  });

  it('leaves a fact unknown when its read fails, and keeps the last snapshot when staleness fails', async () => {
    const project = testProject({
      ports: {
        facts: {
          pdfCurrent: () => Promise.reject(new Error('no pdf')),
          knowledgeBase: () => Promise.resolve(undefined),
          templateName: (id) => id,
        },
      },
    });
    await project.model.refreshNow();
    expect(project.model.snapshot).toMatchObject({ live: true, facts: { pdfCurrent: undefined } });
    const before = project.model.snapshot;
    project.state.stale = [{ artifactId: 'x', reason: 'NEVER_PRODUCED' }];
    const detector = await import('@acadus/core');
    const service = project.workspace.get(detector.StalenessDetectorKey);
    service.allStale = () => Promise.reject(new Error('disk gone'));
    await project.model.refreshNow();
    expect(project.model.snapshot).toBe(before);
  });

  it('computes again once when something changes during a computation', async () => {
    const project = testProject();
    let release: () => void = () => undefined;
    const detector = (await import('@acadus/core')).StalenessDetectorKey;
    const service = project.workspace.get(detector);
    const original = service.allStale.bind(service);
    let first = true;
    service.allStale = async () => {
      if (first) {
        first = false;
        await new Promise<void>((resolve) => (release = resolve));
      }
      return original();
    };
    const running = project.model.refreshNow();
    await settle();
    project.model.schedule();
    await project.test.platform.clock.advance(REFRESH_DELAY_MS);
    release();
    await running;
    await settle();
    expect(project.model.computations).toBe(2);
  });

  it('stops after dispose', async () => {
    const project = testProject();
    project.model.dispose();
    project.test.platform.events.emit('graphRebuilt');
    await project.test.platform.clock.advance(REFRESH_DELAY_MS * 2);
    await settle();
    expect(project.staleCalls.count).toBe(0);
  });

  it('contains a listener that throws', async () => {
    const project = testProject();
    const seen: number[] = [];
    project.model.onDidChange(() => {
      throw new Error('bad view');
    });
    project.model.onDidChange(() => seen.push(1));
    await project.model.refreshNow();
    expect(seen).toEqual([1]);
  });
});
