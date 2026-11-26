import { describe, expect, it } from 'vitest';
import {
  LaTeXPdfSyncServiceKey,
  ProvenanceGraphServiceKey,
  StalenessDetectorKey,
} from '@acadus/core';
import { createTestWorkspace } from '@acadus/core/testing';
import { startChangeProcessing } from '../../../src/shell/changeProcessor';

function build(options: { affected?: boolean; failRebuild?: boolean } = {}) {
  const calls: string[] = [];
  const { workspace, platform } = createTestWorkspace({
    root: '/p',
    registrations: [
      (registry) => {
        registry.register(
          ProvenanceGraphServiceKey,
          () =>
            ({
              affectedBy: () => new Set(options.affected ? ['x'] : []),
              rebuild: () => {
                calls.push('rebuild');
                return options.failRebuild
                  ? Promise.reject(new Error('manifest unreadable'))
                  : Promise.resolve({});
              },
            }) as never,
        );
        registry.register(
          StalenessDetectorKey,
          () =>
            ({
              recomputeAfterChange: (paths: ReadonlySet<string>) => {
                calls.push(`staleness ${[...paths].join(',')}`);
                return Promise.resolve([]);
              },
            }) as never,
        );
        registry.register(
          LaTeXPdfSyncServiceKey,
          () =>
            ({
              onInputChanged: () => {
                calls.push('inputChanged');
                return Promise.resolve();
              },
            }) as never,
        );
      },
    ],
  });
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 5));
  return { workspace, platform, calls, settle };
}

describe('startChangeProcessing', () => {
  it('rebuilds the graph and tells the PDF sync when a .tex file changed', async () => {
    const { workspace, platform, calls, settle } = build();
    startChangeProcessing(workspace);
    platform.events.emit('filesChanged', { paths: ['paper/main.tex'] });
    await settle();
    expect(calls).toEqual(['rebuild', 'inputChanged']);
  });

  it('tells the PDF sync about a .sty file without rebuilding the graph', async () => {
    const { workspace, platform, calls, settle } = build();
    startChangeProcessing(workspace);
    platform.events.emit('filesChanged', { paths: ['paper/acadus.sty'] });
    await settle();
    expect(calls).toEqual(['inputChanged']);
  });

  it('recomputes staleness for affected producers and rebuilds for the manifest', async () => {
    const { workspace, platform, calls, settle } = build({ affected: true });
    startChangeProcessing(workspace);
    platform.events.emit('filesChanged', { paths: ['.acadus/manifest.yaml', 'scripts/a.py'] });
    await settle();
    expect(calls).toEqual(['rebuild', 'staleness .acadus/manifest.yaml,scripts/a.py']);
  });

  it('does nothing for files that no producer uses, for .bib files and for Acadus churn', async () => {
    const { workspace, platform, calls, settle } = build();
    startChangeProcessing(workspace);
    platform.events.emit('filesChanged', { paths: ['notes/todo.md', 'refs.bib'] });
    platform.events.emit('filesChanged', { paths: ['.acadus/runs/r.json', '.acadus/graph.json'] });
    await settle();
    expect(calls).toEqual([]);
  });

  it('processes batches one after another and survives a failure', async () => {
    const { workspace, platform, calls, settle } = build({ failRebuild: true });
    startChangeProcessing(workspace);
    platform.events.emit('filesChanged', { paths: ['a.tex'] });
    platform.events.emit('filesChanged', { paths: ['b.sty'] });
    await settle();
    expect(calls).toEqual(['rebuild', 'inputChanged']);
    expect(
      workspace.platform.log && platform.log.entries.map((e) => String(e.message)).join('\n'),
    ).toContain('Processing file changes failed: manifest unreadable');
  });

  it('stops after dispose, and does nothing when the services are not registered', async () => {
    const built = build();
    const handle = startChangeProcessing(built.workspace);
    handle.dispose();
    built.platform.events.emit('filesChanged', { paths: ['a.tex'] });
    await built.settle();
    expect(built.calls).toEqual([]);

    const { workspace, platform } = createTestWorkspace({ root: '/q' });
    expect(() => startChangeProcessing(workspace).dispose()).not.toThrow();
    platform.events.emit('filesChanged', { paths: ['a.tex'] });
  });
});
