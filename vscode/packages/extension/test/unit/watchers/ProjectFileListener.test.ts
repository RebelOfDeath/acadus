import { describe, expect, it } from 'vitest';
import { createTestWorkspace, ManualClock } from '@acadus/core/testing';
import type { Disposable } from '@acadus/core';
import {
  type FileEventSource,
  ProjectFileListener,
} from '../../../src/platform/watchers/ProjectFileListener';

class FakeSource implements FileEventSource {
  emit: ((absolutePath: string) => void) | undefined;
  disposed = false;
  watch(_root: string, onEvent: (absolutePath: string) => void): Disposable {
    this.emit = onEvent;
    return {
      dispose: () => {
        this.disposed = true;
      },
    };
  }
}

function create(root = '/project') {
  const { workspace, platform } = createTestWorkspace({ root });
  const clock = new ManualClock();
  const source = new FakeSource();
  const listener = new ProjectFileListener(workspace, source, clock);
  return { workspace, platform, clock, source, listener };
}

describe('ProjectFileListener', () => {
  it('raises filesChanged with project-relative paths after the debounce', async () => {
    const { platform, clock, source } = create();
    source.emit?.('/project/scripts/a.py');
    source.emit?.('/project/paper/main.tex');
    await clock.advance(300);
    expect(platform.events.payloadsOf('filesChanged')).toEqual([
      { paths: ['paper/main.tex', 'scripts/a.py'] },
    ]);
    expect(platform.events.names).toEqual(['filesChanged']);
  });

  it('raises manifestChanged and configChanged for the project layer with the batch', async () => {
    const { platform, clock, source } = create();
    source.emit?.('/project/.acadus/manifest.yaml');
    source.emit?.('/project/.acadus/acadus.conf');
    await clock.advance(300);
    expect(platform.events.names).toEqual(['filesChanged', 'manifestChanged', 'configChanged']);
    expect(platform.events.payloadsOf('configChanged')).toEqual([{ layer: 'project' }]);
  });

  it('drops paths outside the folder, ignored paths and sibling folders with a common prefix', async () => {
    const { platform, clock, source } = create();
    source.emit?.('/other/file.py');
    source.emit?.('/project-two/file.py');
    source.emit?.('/project/node_modules/x.js');
    source.emit?.('/project/.acadus/runs/r.json');
    await clock.advance(1000);
    expect(platform.events.recorded).toEqual([]);
  });

  it('handles paths with spaces and unicode', async () => {
    const { platform, clock, source } = create('/home/me/acadus tëst 项目');
    source.emit?.('/home/me/acadus tëst 项目/data/结果 1.csv');
    await clock.advance(300);
    expect(platform.events.payloadsOf('filesChanged')).toEqual([{ paths: ['data/结果 1.csv'] }]);
  });

  it('flushes on request and stops everything on dispose', async () => {
    const { platform, clock, source, listener } = create();
    source.emit?.('/project/a.py');
    listener.flush();
    expect(platform.events.payloadsOf('filesChanged')).toHaveLength(1);
    source.emit?.('/project/b.py');
    listener.dispose();
    await clock.advance(1000);
    expect(source.disposed).toBe(true);
    expect(platform.events.payloadsOf('filesChanged')).toHaveLength(1);
  });
});
