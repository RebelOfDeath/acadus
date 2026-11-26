import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createTempProject } from '@acadus/core/testing';
import { defineSuite } from '../support/definition';
import { hostile, pluginCheckout } from '../support/projects';

export const suite = defineSuite({
  name: 'views',
  testFile: 'views.test',
  harness: true,
  async open() {
    const plugin = await pluginCheckout();
    if (!plugin) return undefined;
    const project = await createTempProject(
      path.join(plugin, 'examples', 'iris-classification'),
      hostile,
    );
    // Run records for the Runs view: one that finished, one that failed with an error file, one still running.
    await mkdir(project.resolve('.acadus', 'runs'), { recursive: true });
    const record = (id: string, extra: Record<string, unknown>) =>
      writeFile(
        project.resolve('.acadus', 'runs', `${id}.json`),
        JSON.stringify({
          schema_version: 2,
          run_id: id,
          producer_id: 'train',
          runner: 'built-in',
          state_history: [],
          script: 'scripts/train.py',
          ...extra,
        }),
      );
    await record('train-ok', {
      state: 'finished',
      timestamp: '2026-11-26T10:00:00Z',
      exit_code: 0,
      duration_ms: 900,
    });
    await record('train-bad', {
      state: 'failed',
      timestamp: '2026-11-26T11:00:00Z',
      exit_code: 2,
      duration_ms: 400,
      stderr_file: 'train-bad.err',
    });
    await writeFile(project.resolve('.acadus', 'runs', 'train-bad.err'), 'Traceback: it failed\n');
    await record('train-live', {
      state: 'running',
      runner: 'acadus-exp',
      timestamp: '2026-11-26T12:00:00Z',
    });
    return { target: project.dir, projects: [project] };
  },
});
