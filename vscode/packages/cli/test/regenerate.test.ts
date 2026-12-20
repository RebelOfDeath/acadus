import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TempProject } from '@acadus/core/testing';
import type { RegenerateOutput } from '../src/commands/regenerate';
import type { StatusReport } from '../src/commands/status';
import { cli, hasPython, makeHome, type Sandbox, tinyProject } from './helpers';

describe('acadus regenerate', () => {
  let project: TempProject;
  let home: Sandbox;
  beforeEach(async () => {
    project = await tinyProject();
    home = await makeHome();
  });
  afterEach(async () => {
    await project.dispose();
    await home.dispose();
  });

  it('needs an artifact or --all-stale', async () => {
    const run = await cli(['regenerate'], { cwd: project.dir, home: home.home });
    expect(run.code).toBe(2);
    expect(run.stderr).toContain('--all-stale');
  });

  it('refuses an unknown artifact', async () => {
    const run = await cli(['regenerate', 'nope'], { cwd: project.dir, home: home.home });
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("Unknown artifact 'nope'");
  });

  it.skipIf(!hasPython())(
    'reruns the producer of an artifact and writes the value into the values file',
    async () => {
      const run = await cli(['regenerate', 'accuracy', '--no-ai'], {
        cwd: project.dir,
        home: home.home,
      });
      expect(run.stderr).not.toContain('failed');
      expect(run.code).toBe(0);
      expect(run.stdout).toMatch(/ok\s+summary/);
      expect(run.stdout).toContain('Nothing stale.');
      const values = await readFile(project.resolve('acadus-values.tex'), 'utf8');
      expect(values).toContain('93.00');

      const status = await cli(['status', '--json'], { cwd: project.dir, home: home.home });
      expect((JSON.parse(status.stdout) as StatusReport).stale).toEqual([]);
    },
  );

  it.skipIf(!hasPython())('reruns everything stale with --all-stale and prints JSON', async () => {
    const run = await cli(['regenerate', '--all-stale', '--no-ai', '--json'], {
      cwd: project.dir,
      home: home.home,
    });
    expect(run.code).toBe(0);
    const output = JSON.parse(run.stdout) as RegenerateOutput;
    expect(output.runs.map((r) => [r.producerId, r.succeeded])).toEqual([['summary', true]]);
    expect(output.runs[0]?.changedArtifacts).toEqual(['accuracy']);
    expect(output.remainingStale).toEqual([]);
  });

  it.skipIf(!hasPython())('exits with 1 and shows the error when a producer fails', async () => {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(project.resolve('scripts', 'summary.py'), 'raise SystemExit("boom")\n');
    const run = await cli(['regenerate', '--all-stale', '--no-ai'], {
      cwd: project.dir,
      home: home.home,
    });
    expect(run.code).toBe(1);
    expect(run.stdout).toMatch(/failed\s+summary/);
    expect(run.stdout).toContain('boom');
  });
});
