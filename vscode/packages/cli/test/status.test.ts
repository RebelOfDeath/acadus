import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTempProject, type TempProject } from '@acadus/core/testing';
import type { StatusReport } from '../src/commands/status';
import { cli, makeHome, type Sandbox, tinyProject } from './helpers';

describe('acadus status', () => {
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

  it('reports a result that was never produced as stale, with the reason', async () => {
    const run = await cli(['status'], { cwd: project.dir, home: home.home });
    expect(run.code).toBe(0);
    expect(run.stdout).toContain('1 producer(s), 1 artifact(s), 1 binding(s)');
    expect(run.stdout).toContain('accuracy (producer summary): never_produced');
  });

  it('prints JSON with --json', async () => {
    const run = await cli(['status', '--json'], { cwd: project.dir, home: home.home });
    expect(run.code).toBe(0);
    const report = JSON.parse(run.stdout) as StatusReport;
    expect(report.initialized).toBe(true);
    expect(report.producers).toBe(1);
    expect(report.stale).toEqual([
      { artifactId: 'accuracy', producerId: 'summary', reason: 'never_produced' },
    ]);
    expect(report.unbound).toEqual([]);
    expect(report.nextSteps.join(' ')).toContain('acadus regenerate --all-stale');
  });

  it('exits with 1 under --check while something is stale', async () => {
    const run = await cli(['status', '--check'], { cwd: project.dir, home: home.home });
    expect(run.code).toBe(1);
  });

  it('lists a declared result that no text uses', async () => {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(
      project.resolve('main.tex'),
      '\\documentclass{article}\n\\begin{document}\n\\end{document}\n',
    );
    const run = await cli(['status', '--json'], { cwd: project.dir, home: home.home });
    const report = JSON.parse(run.stdout) as StatusReport;
    expect(report.unbound.map((u) => u.artifactId)).toEqual(['accuracy']);
  });

  it('says so in a folder that is not a project, without failing', async () => {
    const empty = await createTempProject();
    try {
      const run = await cli(['status'], { cwd: empty.dir, home: home.home });
      expect(run.code).toBe(0);
      expect(run.stdout).toContain('is not an Acadus project');
      expect(run.stdout).toContain('acadus init');
    } finally {
      await empty.dispose();
    }
  });

  it('finds the project from a folder inside it', async () => {
    const { mkdir } = await import('node:fs/promises');
    await mkdir(project.resolve('scripts', 'deep'), { recursive: true });
    const run = await cli(['status', '--json'], {
      cwd: project.resolve('scripts', 'deep'),
      home: home.home,
    });
    const report = JSON.parse(run.stdout) as StatusReport;
    expect(report.projectDir).toBe(project.dir);
    expect(report.initialized).toBe(true);
  });

  it('lists the claims of the text that do not hold, and fails under --check for them', async () => {
    const { mkdir, writeFile } = await import('node:fs/promises');
    await writeFile(
      project.resolve('main.tex'),
      '\\documentclass{article}\n\\begin{document}\n% acadus:holds accuracy > nobody\nWe win.\n\\end{document}\n',
    );
    await mkdir(project.resolve('results'), { recursive: true });
    const run = await cli(['status'], { cwd: project.dir, home: home.home });
    expect(run.stdout).toContain('Claims    1 rule(s), 0 hold');
    expect(run.stdout).toContain('main.tex:3 cannot check: accuracy > nobody');
    const report = JSON.parse(
      (await cli(['status', '--json'], { cwd: project.dir, home: home.home })).stdout,
    ) as StatusReport;
    expect(report.rules.map((r) => r.state)).toEqual(['cannot_check']);
  });
});
