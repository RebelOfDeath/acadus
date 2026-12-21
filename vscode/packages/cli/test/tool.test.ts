import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TempProject } from '@acadus/core/testing';
import { cli, hasPython, makeHome, type Sandbox, tinyProject } from './helpers';

describe('acadus tool', () => {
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

  it('lists every tool with --list', async () => {
    const run = await cli(['tool', '--list'], { cwd: project.dir, home: home.home });
    expect(run.code).toBe(0);
    expect(run.stdout).toContain('acadus_list_producers\t');
    expect(run.stdout).toContain('acadus_check_citations\t');
  });

  it('runs a tool by its short name and prints its JSON', async () => {
    const run = await cli(['tool', 'list_producers'], { cwd: project.dir, home: home.home });
    expect(run.code).toBe(0);
    const result = JSON.parse(run.stdout) as { producers: { id: string }[] };
    expect(result.producers.map((p) => p.id)).toEqual(['summary']);
  });

  it('passes the JSON arguments to the tool', async () => {
    const run = await cli(['tool', 'acadus_explain_freshness', '{"producerId": "summary"}'], {
      cwd: project.dir,
      home: home.home,
    });
    expect(run.code).toBe(0);
    expect(run.stdout).toContain('summary');
  });

  it('exits with 2 for an unknown tool or arguments that are not a JSON object', async () => {
    const unknown = await cli(['tool', 'no_such_tool'], { cwd: project.dir, home: home.home });
    expect(unknown.code).toBe(2);
    expect(unknown.stderr).toContain("Unknown tool 'acadus_no_such_tool'");
    const bad = await cli(['tool', 'list_producers', '[1]'], { cwd: project.dir, home: home.home });
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain('one JSON object');
  });

  it.runIf(hasPython())('prints a plain text result, such as a run log, as it is', async () => {
    const regen = await cli(['tool', 'regenerate', '{"producerId": "summary"}'], {
      cwd: project.dir,
      home: home.home,
    });
    expect(regen.code).toBe(0);
    const runId = (JSON.parse(regen.stdout) as { runs: { runId: string }[] }).runs[0]?.runId;
    const log = await cli(['tool', 'read_run_log', JSON.stringify({ runId, stream: 'stdout' })], {
      cwd: project.dir,
      home: home.home,
    });
    expect(log.stderr).not.toContain('SyntaxError');
    expect(log.code).toBe(0);
    expect(() => JSON.parse(log.stdout) as unknown).toThrow();
  });

  it('exits with 1 when the tool reports an error', async () => {
    const run = await cli(['tool', 'explain_freshness', '{"producerId": "missing"}'], {
      cwd: project.dir,
      home: home.home,
    });
    expect(run.code).toBe(1);
    expect(run.stderr).toMatch(/^acadus: /);
  });
});
