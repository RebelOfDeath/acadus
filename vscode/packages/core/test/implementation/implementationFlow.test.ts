import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { type AgentResult, type ImplementationRecord, isValidImplementationId } from '../../src';
import {
  GitWork,
  ImplementationError,
  decodeRecord,
  encodeRecord,
  readRecordFile,
  recordFile,
} from '../../src/implementation';
import { useTempProjects } from '../../src/testing/vitest';
import {
  FULL_COMMIT,
  type Harness,
  IDEA_ID,
  PLAN_ID,
  SUMMARY_JSON,
  createHarness,
  manifestWithProbe,
} from './harness';
import { SchemaCheck } from './schemaCheck';

const temp = useTempProjects();
const posix = process.platform !== 'win32';

async function refused(block: () => Promise<unknown>): Promise<ImplementationError> {
  try {
    await block();
  } catch (error) {
    if (error instanceof ImplementationError) return error;
    throw error;
  }
  throw new Error('expected an ImplementationError');
}

async function assertValidRecord(file: string): Promise<void> {
  const json = JSON.parse(await readFile(file, 'utf8')) as { id: string };
  expect(SchemaCheck.implementationRecord().validate(json)).toEqual([]);
  expect(path.basename(file)).toBe(`${json.id}.json`);
}

async function setting(h: Harness, key: string, value: unknown): Promise<void> {
  await (h.platform.settings as { update(k: string, v: unknown, t: string): Promise<void> }).update(
    key,
    value,
    key === 'acadus.implementation.worktreeRoot' ? 'workspace' : 'user',
  );
}

async function onlyKb(h: Harness): Promise<void> {
  await setting(h, 'acadus.implementation.mcp.ide', false);
  await setting(h, 'acadus.implementation.mcp.exp', false);
}

describe('the implement flow', () => {
  it('end to end writes the record at start and at the end and commits it on the branch', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    const baseHead = (await h.git().head())!;
    let during: ImplementationRecord | undefined;
    let duringFile = '';
    let trackedWhileRunning = false;
    h.agents.behavior = async (job) => {
      const wt = job.workspace!;
      const dir = path.join(wt, '.acadus', 'implementations');
      const { readdir } = await import('node:fs/promises');
      const names = await readdir(dir);
      expect(names).toHaveLength(1);
      duringFile = path.join(dir, names[0]!);
      during = await readRecordFile(h.platform.fs, duringFile);
      trackedWhileRunning = (
        await h.git(wt).run('ls-files', '--error-unmatch', `.acadus/implementations/${names[0]}`)
      ).ok;
      return h.agentWork(wt);
    };

    const outcome = await h.impl.implement(plan.id);

    const running = during!;
    expect(running.state).toBe('running');
    expect(running.head_commit).toBeNull();
    expect(running.ended_at).toBeNull();
    expect(running.base_commit).toBe(baseHead);
    expect(running.id).toBe(outcome.record.id);
    expect(running.agent.job_id).toBe(h.agents.submitted[0]!.id);
    expect(trackedWhileRunning).toBe(true);
    await assertValidRecord(duringFile);

    const rec = outcome.record;
    const wt = await h.impl.worktreePath(plan.id);
    expect(outcome.worktree).toBe(wt);
    expect(outcome.done).toBe(true);
    expect(rec.state).toBe('done');
    expect(rec.branch).toBe(`acadus/${plan.id}`);
    expect(rec.producers).toEqual(['probe']);
    expect(rec.checks.map((c) => c.check)).toEqual([
      'manifest-valid',
      'producer-declares-tests',
      'smoke-run',
    ]);
    expect(rec.checks.every((c) => c.status === 'passed')).toBe(true);
    expect(rec.checks.at(-1)?.message).toBe('probe-2026-10-31T10-00-00-001');
    expect(rec.base_commit).toMatch(FULL_COMMIT);
    expect(rec.head_commit).toMatch(FULL_COMMIT);
    expect(rec.agent.engine).toBe('fake');
    expect(rec.ended_at).not.toBeNull();
    expect(rec.created_at).toBe(running.created_at);

    await assertValidRecord(recordFile(wt, rec.id));
    const onBranch = await h
      .git()
      .showFile(`acadus/${plan.id}`, `.acadus/implementations/${rec.id}.json`);
    expect(onBranch).toBe(await readFile(recordFile(wt, rec.id), 'utf8'));
    // head_commit is the agent's last commit; the record's own commit comes after it.
    const tip = (await h.git().resolve(`acadus/${plan.id}`))!;
    expect(rec.head_commit).toBe(await h.git().resolve(`${tip}~1`));
    const subject = await h.git(wt).run('log', '-1', '--format=%s', rec.head_commit!);
    expect(subject.out.trim()).toBe('Declare the probe producer');
    expect(await h.git().isAncestor(rec.base_commit, rec.head_commit!)).toBe(true);
    // The project checkout is untouched.
    expect(await h.git().head()).toBe(baseHead);
    expect(
      await h.platform.fs.stat(path.join(h.base, '.acadus', 'implementations')),
    ).toBeUndefined();
    expect(h.smokeCalls.map((c) => c.worktree)).toEqual([wt]);
    expect(h.smokeCalls[0]?.producer).toBe('probe');
    expect(h.smokeCalls[0]?.params).toEqual({ n: '5' });
  });

  it('the job follows the implement contract', async () => {
    const h = await createHarness(temp);
    await setting(h, 'acadus.implementation.timeoutMinutes', 7);
    await setting(h, 'acadus.implementation.maxCostUsd', 3.5);
    await onlyKb(h);
    const plan = await h.approvedPlan();
    await h.impl.implement(plan.id);

    const job = h.agents.submitted[0]!;
    expect(job.role).toBe('implement');
    expect(job.kind).toBe('agentic');
    expect(job.permissions?.profile).toBe('edit-and-run');
    expect(job.workspace).toBe(await h.impl.worktreePath(plan.id));
    expect(job.limits?.timeoutMs).toBe(7 * 60_000);
    expect(job.limits?.maxCostUsd).toBe(3.5);
    expect(job.promptTemplate).toEqual({ id: 'implement', version: 1 });
    expect(job.output?.type).toBe('json-schema');
    // The fake engine cannot deny tools by name, so acadus-kb is not offered, and the person is told.
    expect(job.mcp).toEqual([]);
    expect(job.permissions?.deniedTools).toEqual([]);
    expect(job.prompt).toContain('Measure calibration with and without uncertainty.');
    expect(job.prompt.startsWith('Implement this plan.\n\n---\nid: plan-trust-probe-m4n8r1')).toBe(
      true,
    );
    expect(job.systemPrompt).toContain(plan.id);
    expect(job.systemPrompt).toContain(`acadus/${plan.id}`);
    expect(job.systemPrompt).not.toContain('{{');
  });

  it('uses the settings defaults: 60 minutes and 10 USD', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    const prepared = await h.impl.prepare(plan.id);
    expect(prepared.job.limits).toEqual({ timeoutMs: 60 * 60_000, maxCostUsd: 10 });
  });

  it('the record names the job that will run, and the job has that id', async () => {
    const h = await createHarness(temp);
    const prepared = await h.impl.prepare((await h.approvedPlan()).id);
    expect(prepared.record.agent.job_id).toBe(prepared.job.id);
    expect(prepared.job.id).toMatch(/^implement-\d{8}T\d{6}-[0-9a-f]{6}$/);
  });

  it('acadus-kb is read-only for an engine that can deny tools by name', async () => {
    const h = await createHarness(temp);
    await h.agents.setRow('implement', 'claude-cli');
    await onlyKb(h);
    const prepared = await h.impl.prepare((await h.approvedPlan()).id);
    expect(prepared.job.mcp).toHaveLength(1);
    const server = prepared.job.mcp![0]!;
    expect(server).toMatchObject({ type: 'stdio', name: 'acadus-kb' });
    expect(server.type === 'stdio' && server.args).toEqual([
      '--kb',
      path.join(h.base, 'literature'),
      'serve',
      'mcp',
    ]);
    const denied = prepared.job.permissions?.deniedTools ?? [];
    expect(denied).toContain('mcp__acadus-kb__idea_edit');
    expect(denied).toContain('mcp__acadus-kb__result_record');
    expect(denied).toHaveLength(11);
    expect(prepared.warnings.filter((w) => w.includes('acadus-kb'))).toEqual([]);
  });

  it('acadus-kb is withheld from an engine that cannot deny tools, and the warning says why', async () => {
    const h = await createHarness(temp);
    await onlyKb(h);
    const outcome = await h.impl.implement((await h.approvedPlan()).id);
    expect(h.agents.submitted[0]?.mcp).toEqual([]);
    const warning = outcome.warnings.filter((w) => w.includes('acadus-kb'));
    expect(warning).toHaveLength(1);
    expect(warning[0]).toContain('no read-only MCP mode');
    expect(warning[0]).toContain('the engine fake cannot deny tools by name');
  });

  for (const engine of ['claude-cli', 'fake']) {
    it(`an acadus-kb with a read-only MCP mode is given to ${engine} with nothing denied`, async () => {
      const h = await createHarness(temp);
      h.kb.readOnlyMcp = true;
      await onlyKb(h);
      if (engine !== 'fake') await h.agents.setRow('implement', engine);
      const prepared = await h.impl.prepare((await h.approvedPlan()).id);
      const server = prepared.job.mcp![0]!;
      expect(server.type === 'stdio' && server.args).toEqual([
        '--kb',
        path.join(h.base, 'literature'),
        'serve',
        'mcp',
        '--read-only',
      ]);
      expect(prepared.job.permissions?.deniedTools).toEqual([]);
      expect(prepared.warnings.filter((w) => w.includes('acadus-kb'))).toEqual([]);
    });
  }

  it('an older acadus-kb that has no read-only flag falls back to the deny list with the warning only for other engines', async () => {
    const h = await createHarness(temp);
    await h.agents.setRow('implement', 'claude-cli');
    await onlyKb(h);
    const prepared = await h.impl.prepare((await h.approvedPlan()).id);
    const server = prepared.job.mcp![0]!;
    expect(server.type === 'stdio' && server.args).not.toContain('--read-only');
    expect(prepared.job.permissions?.deniedTools).toContain('mcp__acadus-kb__idea_edit');
  });

  it('a failing mcpReadOnlySupported probe counts as no read-only mode', async () => {
    const h = await createHarness(temp);
    h.kb.mcpReadOnlySupported = () => Promise.reject(new Error('probe failed'));
    await onlyKb(h);
    const prepared = await h.impl.prepare((await h.approvedPlan()).id);
    expect(prepared.job.mcp).toEqual([]);
    expect(prepared.warnings.some((w) => w.includes('no read-only MCP mode'))).toBe(true);
  });

  it('MCP servers follow the settings', async () => {
    const h = await createHarness(temp);
    await setting(h, 'acadus.implementation.mcp.kb', false);
    await setting(h, 'acadus.implementation.mcp.ide', false);
    await setting(h, 'acadus.implementation.mcp.exp', false);
    await h.impl.implement((await h.approvedPlan()).id);
    expect(h.agents.submitted[0]?.mcp).toEqual([]);
  });

  it('with all three servers on and the host server running the job lists acadus-ide, acadus-kb, acadus-exp in that order', async () => {
    const h = await createHarness(temp);
    h.kb.readOnlyMcp = true;
    h.platform.mcp.set({ url: 'http://127.0.0.1:4711/mcp', token: 'secret-token' });
    const exp = path.join(h.scratch, 'bin', posix ? 'acadus-exp' : 'acadus-exp.cmd');
    await mkdir(path.dirname(exp), { recursive: true });
    await writeFile(exp, posix ? '#!/bin/sh\nexit 0\n' : '@echo off\r\n');
    await chmod(exp, 0o755);
    await setting(h, 'acadus.implementation.mcp.exp', true);
    await setting(h, 'acadus.runner.acadusExpExecutable', exp);
    const plan = await h.approvedPlan();
    const prepared = await h.impl.prepare(plan.id);

    expect(prepared.job.mcp!.map((s) => s.name)).toEqual(['acadus-ide', 'acadus-kb', 'acadus-exp']);
    const ide = prepared.job.mcp![0]!;
    expect(ide).toMatchObject({
      type: 'http',
      url: 'http://127.0.0.1:4711/mcp',
      headers: { Authorization: 'Bearer ${ACADUS_MCP_TOKEN}' },
    });
    expect(prepared.job.env).toMatchObject({ ACADUS_MCP_TOKEN: 'secret-token' });
    const expServer = prepared.job.mcp![2]!;
    expect(expServer).toMatchObject({
      type: 'stdio',
      command: exp,
      args: ['--project', await h.impl.worktreePath(plan.id), 'serve', 'mcp'],
    });
    // The token is in the environment only.
    expect(JSON.stringify(prepared.job.mcp)).not.toContain('secret-token');
    expect(JSON.stringify(prepared.job.permissions)).not.toContain('secret-token');
  });

  it('without a running host server acadus-ide is absent and nothing fails', async () => {
    const h = await createHarness(temp);
    h.kb.readOnlyMcp = true;
    const prepared = await h.impl.prepare((await h.approvedPlan()).id);
    expect(prepared.job.mcp!.map((s) => s.name)).not.toContain('acadus-ide');
    expect(prepared.job.env).toBeUndefined();
  });

  it('acadus-exp is left out when it cannot be found', async () => {
    const h = await createHarness(temp);
    await setting(h, 'acadus.implementation.mcp.exp', true);
    await setting(
      h,
      'acadus.runner.acadusExpExecutable',
      path.join(h.scratch, 'nope', 'acadus-exp'),
    );
    const prepared = await h.impl.prepare((await h.approvedPlan()).id);
    expect(prepared.job.mcp!.map((s) => s.name)).not.toContain('acadus-exp');
  });

  it('acadus-kb is left out when the knowledge base is not a present folder or has no executable', async () => {
    const h = await createHarness(temp);
    h.kb.readOnlyMcp = true;
    await onlyKb(h);
    h.kb.folderPath = undefined;
    expect((await h.impl.prepare((await h.approvedPlan()).id)).job.mcp).toEqual([]);
    const other = await createHarness(temp);
    other.kb.readOnlyMcp = true;
    await onlyKb(other);
    other.kb.exe = undefined;
    expect((await other.impl.prepare((await other.approvedPlan()).id)).job.mcp).toEqual([]);
  });

  it('each check can fail: a manifest that does not parse', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    h.agents.behavior = async (job) => {
      const wt = job.workspace!;
      await writeFile(
        path.join(wt, '.acadus', 'manifest.yaml'),
        'version: 1\nproducers:\n  - id: broken\n',
      );
      await h.git(wt).add('.acadus/manifest.yaml');
      await h.git(wt).commit('Break the manifest');
      return { status: 'succeeded', text: SUMMARY_JSON };
    };
    const bad = await h.impl.implement(plan.id);
    expect(bad.record.state).toBe('failed');
    const byName = Object.fromEntries(bad.record.checks.map((c) => [c.check, c]));
    expect(byName['manifest-valid']?.status).toBe('failed');
    expect(byName['manifest-valid']?.message).toContain('script');
    expect(byName['smoke-run']?.status).toBe('skipped');
    expect(byName['smoke-run']?.message).toBe(
      'The manifest is not valid, so the smoke run was not started.',
    );
    expect(h.smokeCalls).toEqual([]);
    await assertValidRecord(recordFile(bad.worktree, bad.record.id));
  });

  it('a manifest that was deleted fails the manifest check with its own text', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    h.agents.behavior = async (job) => {
      const wt = job.workspace!;
      await h.git(wt).run('rm', '-q', '.acadus/manifest.yaml');
      await h.git(wt).commit('Remove the manifest');
      return { status: 'succeeded', text: SUMMARY_JSON };
    };
    const out = await h.impl.implement(plan.id);
    const check = out.record.checks.find((c) => c.check === 'manifest-valid');
    expect(check?.message).toBe('There is no .acadus/manifest.yaml in the worktree.');
    expect(out.record.producers).toEqual([]);
  });

  it('a manifest problem message is cut at 1500 characters', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    h.agents.behavior = async (job) => {
      const wt = job.workspace!;
      const many = Array.from({ length: 80 }, (_, i) => `  - id: broken${i}\n`).join('');
      await writeFile(path.join(wt, '.acadus', 'manifest.yaml'), `version: 1\nproducers:\n${many}`);
      return { status: 'succeeded', text: SUMMARY_JSON };
    };
    const out = await h.impl.implement(plan.id);
    const message = out.record.checks[0]?.message ?? '';
    expect(message.length).toBeLessThanOrEqual(1500);
    expect(message.length).toBeGreaterThan(1000);
  });

  it('a producer without tests fails the tests check', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    h.agents.behavior = (job) => h.agentWork(job.workspace!, { tests: false });
    const o = await h.impl.implement(plan.id);
    const c = Object.fromEntries(o.record.checks.map((x) => [x.check, x]));
    expect(c['manifest-valid']?.status).toBe('passed');
    expect(c['producer-declares-tests']?.status).toBe('failed');
    expect(c['producer-declares-tests']?.message).toBe(
      `No added or changed producer (probe) declares tests: ${IDEA_ID}@2.`,
    );
    expect(c['smoke-run']?.status).toBe('passed');
    expect(o.record.state).toBe('failed');
    expect(o.record.producers).toEqual(['probe']);
  });

  it('a tests declaration for another version does not count', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    await h.plans.write({ ...plan, idea: { ...plan.idea, version: 3 } });
    await h.git().commitFiles('Plan for version 3', `.acadus/plans/${plan.id}.md`);
    const o = await h.impl.implement(plan.id);
    expect(o.record.checks.find((c) => c.check === 'producer-declares-tests')?.status).toBe(
      'failed',
    );
  });

  it('an unchanged manifest has no producers and fails', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan({ smokeProducer: 'existing' });
    h.agents.behavior = async (job) => {
      const wt = job.workspace!;
      await writeFile(path.join(wt, 'notes.txt'), 'nothing to declare\n');
      await h.git(wt).add('notes.txt');
      await h.git(wt).commit('Add notes');
      return { status: 'succeeded', text: SUMMARY_JSON };
    };
    const o = await h.impl.implement(plan.id);
    expect(o.record.producers).toEqual([]);
    const c = Object.fromEntries(o.record.checks.map((x) => [x.check, x]));
    expect(c['producer-declares-tests']?.status).toBe('failed');
    expect(c['producer-declares-tests']?.message).toContain('no added or changed producer');
    expect(o.record.state).toBe('failed');
    await assertValidRecord(recordFile(o.worktree, o.record.id));
  });

  it('a smoke producer missing from the manifest fails when nothing else can stand in for it', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan({ smokeProducer: 'ghost' });
    h.agents.behavior = async (job) => {
      const wt = job.workspace!;
      await writeFile(path.join(wt, 'notes.txt'), 'no producer\n');
      await h.git(wt).add('notes.txt');
      await h.git(wt).commit('Add notes');
      return { status: 'succeeded', text: SUMMARY_JSON };
    };
    const o = await h.impl.implement(plan.id);
    const smoke = o.record.checks.find((c) => c.check === 'smoke-run');
    expect(smoke?.status).toBe('failed');
    expect(smoke?.message).toBe("The plan's smoke producer 'ghost' is not in the manifest.");
    expect(h.smokeCalls).toEqual([]);
  });

  it('a renamed producer is run when it is the only one added or changed', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan({ smokeProducer: 'ghost' });
    const o = await h.impl.implement(plan.id);
    expect(h.smokeCalls[0]?.producer).toBe('probe');
    const c = o.record.checks.find((x) => x.check === 'smoke-run')!;
    expect(c.status).toBe('passed');
    expect(c.message).toBe(
      "probe-2026-10-31T10-00-00-001 (the plan named 'ghost'; ran 'probe', the only producer added or changed)",
    );
  });

  it('a failing smoke run is recorded with its reason', async () => {
    const h = await createHarness(temp);
    h.smoke.answer = () => ({
      passed: false,
      runId: 'probe-1',
      message: 'run probe-1: exit code 2',
    });
    const o = await h.impl.implement((await h.approvedPlan()).id);
    const c = o.record.checks.find((x) => x.check === 'smoke-run')!;
    expect(c.status).toBe('failed');
    expect(c.message).toBe('run probe-1: exit code 2');
    expect(o.record.state).toBe('failed');
    expect(o.record.head_commit).not.toBeNull();
    await assertValidRecord(recordFile(o.worktree, o.record.id));
  });

  it('a smoke message is cut at 1900 characters', async () => {
    const h = await createHarness(temp);
    h.smoke.answer = () => ({ passed: false, runId: null, message: 'x'.repeat(5000) });
    const o = await h.impl.implement((await h.approvedPlan()).id);
    expect(o.record.checks.at(-1)?.message).toHaveLength(1900);
    await assertValidRecord(recordFile(o.worktree, o.record.id));
  });

  it('a smoke runner that throws fails the check', async () => {
    const h = await createHarness(temp);
    h.smoke.answer = () => {
      throw new Error('boom');
    };
    const o = await h.impl.implement((await h.approvedPlan()).id);
    const c = o.record.checks.find((x) => x.check === 'smoke-run')!;
    expect(c.status).toBe('failed');
    expect(c.message).toBe('The smoke run could not start: boom');
  });

  it('cancelling marks the record abandoned', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    h.agents.behavior = async (job) => {
      await writeFile(path.join(job.workspace!, 'partial.txt'), 'half done\n');
      return { status: 'cancelled', text: '', error: 'cancelled' };
    };
    const o = await h.impl.implement(plan.id);
    expect(o.record.state).toBe('abandoned');
    expect(o.record.ended_at).not.toBeNull();
    expect(o.record.checks).toEqual([]);
    // head_commit is the worktree's HEAD when the job ended: the record's start commit, before its own final commit.
    const tipOfBranch = (await h.git().resolve(`acadus/${plan.id}`))!;
    expect(o.record.head_commit).toMatch(FULL_COMMIT);
    expect(o.record.head_commit).toBe(await h.git().resolve(`${tipOfBranch}~1`));
    expect(h.smokeCalls).toEqual([]);
    await assertValidRecord(recordFile(o.worktree, o.record.id));
    const committed = await h
      .git()
      .showFile(`acadus/${plan.id}`, `.acadus/implementations/${o.record.id}.json`);
    expect(committed).toContain('"state": "abandoned"');
    // Nothing is committed for the half-done work: checks are not run and leftovers stay as they were.
    const log = await h.git(o.worktree).run('log', '--format=%s');
    expect(log.out).toContain(`Record that implementation ${o.record.id} was abandoned`);
    expect(log.out).not.toContain('Commit the remaining changes');
  });

  for (const status of ['failed', 'timed_out'] as const) {
    it(`a ${status} job ends failed with the smoke run skipped`, async () => {
      const h = await createHarness(temp);
      const plan = await h.approvedPlan();
      h.agents.behavior = () => ({ status, text: '', error: 'it stopped' });
      const o = await h.impl.implement(plan.id);
      expect(o.record.state).toBe('failed');
      const smoke = o.record.checks.find((c) => c.check === 'smoke-run')!;
      expect(smoke.status).toBe('skipped');
      expect(smoke.message).toBe(
        `The agent job ended as ${status.replace('_', ' ')}, so the smoke run was not started.`,
      );
      expect(o.record.ended_at).not.toBeNull();
      expect(h.smokeCalls).toEqual([]);
      await assertValidRecord(recordFile(o.worktree, o.record.id));
    });
  }

  it('an invalid summary does not fail good work', async () => {
    const h = await createHarness(temp);
    h.agents.behavior = (job) => h.agentWork(job.workspace!, { summary: 'plain words, no JSON' });
    const o = await h.impl.implement((await h.approvedPlan()).id);
    expect(o.agent.status).toBe('invalid_output');
    expect(o.record.state).toBe('done');
    expect(o.summary).toBeUndefined();
    // No summary file is kept for a reply that was not a summary.
    expect(await h.impl.loadSummary(PLAN_ID)).toBeUndefined();
  });

  it('the summary is kept beside the job record and read back', async () => {
    const h = await createHarness(temp);
    const o = await h.impl.implement((await h.approvedPlan()).id);
    expect(o.summary?.hard).toEqual(['The CSV has no header row']);
    const file = path.join(
      h.base,
      '.acadus',
      'agent-jobs',
      `${o.record.agent.job_id}.summary.json`,
    );
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
      summary: 'Built the probe producer',
      deviations: ['Used a smaller sample'],
      assumptions_changed: ['Latency matters less than expected'],
      hard: ['The CSV has no header row'],
      revised_statement: '',
    });
    expect(await h.impl.loadSummary(PLAN_ID)).toEqual({
      summary: 'Built the probe producer',
      deviations: ['Used a smaller sample'],
      assumptionsChanged: ['Latency matters less than expected'],
      hard: ['The CSV has no header row'],
      revisedStatement: '',
    });
  });

  it('uncommitted work is committed before the checks', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    h.agents.behavior = async (job) => {
      const wt = job.workspace!;
      await mkdir(path.join(wt, 'scripts'), { recursive: true });
      await writeFile(path.join(wt, 'scripts', 'probe.py'), "print('probe')\n");
      await writeFile(path.join(wt, '.acadus', 'manifest.yaml'), manifestWithProbe());
      return { status: 'succeeded', text: SUMMARY_JSON };
    };
    const o = await h.impl.implement(plan.id);
    expect(o.record.state).toBe('done');
    expect(await h.git(o.worktree).dirtyPaths()).toEqual([]);
    const log = await h.git(o.worktree).run('log', '--format=%s');
    expect(log.out).toContain(`Commit the remaining changes of implementation ${o.record.id}`);
  });

  it('the leftover commit leaves the record and runs files out', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    h.agents.behavior = async (job) => {
      const wt = job.workspace!;
      await mkdir(path.join(wt, '.acadus', 'runs'), { recursive: true });
      await writeFile(path.join(wt, '.acadus', 'runs', 'probe-1.json'), '{}\n');
      await writeFile(path.join(wt, 'left.txt'), 'left behind\n');
      return h.agentWork(wt);
    };
    const o = await h.impl.implement(plan.id);
    const tracked = await h.git(o.worktree).run('ls-files');
    expect(tracked.out).toContain('left.txt');
    expect(tracked.out).not.toContain('.acadus/runs/probe-1.json');
  });

  it('commits carry no attribution', async () => {
    const h = await createHarness(temp);
    const o = await h.impl.implement((await h.approvedPlan()).id);
    const log = await h.git(o.worktree).run('log', '--format=%B', `${o.record.base_commit}..HEAD`);
    expect(log.out.toLowerCase()).not.toContain('co-authored-by');
    expect(log.out.toLowerCase()).not.toContain('generated with');
    expect(log.out).not.toContain('Claude');
    expect(log.out).toContain('Start implementation');
    expect(log.out).toContain('Record the outcome of implementation');
  });

  it('an unavailable engine ends the implementation failed and says why', async () => {
    const h = await createHarness(temp);
    h.agents.behavior = () => ({
      status: 'failed',
      text: '',
      error: 'The agent engine "fake" is not available: no login',
      engineUnavailable: true,
    });
    const o = await h.impl.implement((await h.approvedPlan()).id);
    expect(o.record.state).toBe('failed');
    expect(o.agent.error).toContain('not available');
  });

  it('the implementation id is impl-<plan words>-<6 characters> and the start commit touches only the record', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    const prepared = await h.impl.prepare(plan.id);
    expect(prepared.record.id).toMatch(/^impl-trust-probe-[a-z0-9]{6}$/);
    expect(isValidImplementationId(prepared.record.id)).toBe(true);
    const subject = await h.git(prepared.worktree).run('log', '-1', '--format=%s');
    expect(subject.out.trim()).toBe(`Start implementation ${prepared.record.id}`);
    const files = await h.git(prepared.worktree).run('show', '--name-only', '--format=', 'HEAD');
    expect(files.out.trim()).toBe(`.acadus/implementations/${prepared.record.id}.json`);
    await assertValidRecord(recordFile(prepared.worktree, prepared.record.id));
    await h.plans.write({ ...plan, id: 'plan-x-abcdef' });
    await h.git().commitFiles('Add short plan', '.acadus/plans/plan-x-abcdef.md');
    expect((await h.impl.prepare('plan-x-abcdef')).record.id).toMatch(/^impl-x-[a-z0-9]{6}$/);
  });

  it('limits come from the settings, and an invalid value reads as the default', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    (h.platform.settings as unknown as { setRaw(k: string, v: unknown, t: string): void }).setRaw?.(
      'acadus.implementation.maxCostUsd',
      0,
      'user',
    );
    (h.platform.settings as unknown as { setRaw(k: string, v: unknown, t: string): void }).setRaw?.(
      'acadus.implementation.timeoutMinutes',
      0,
      'user',
    );
    const prepared = await h.impl.prepare(plan.id);
    expect(prepared.job.limits).toEqual({ timeoutMs: 60 * 60_000, maxCostUsd: 10 });
  });

  it('two starts at once for the same plan: one wins and the other is refused', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    const results = await Promise.allSettled([h.impl.prepare(plan.id), h.impl.prepare(plan.id)]);
    const won = results.filter((r) => r.status === 'fulfilled');
    const lost = results.filter((r) => r.status === 'rejected');
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect((lost[0] as PromiseRejectedResult).reason).toBeInstanceOf(ImplementationError);
    // The winner's worktree and branch are intact.
    const wt = (won[0] as PromiseFulfilledResult<{ worktree: string }>).value.worktree;
    expect((await h.platform.fs.stat(wt))?.type).toBe('directory');
    expect(await h.git().branchExists(`acadus/${plan.id}`)).toBe(true);
  });

  it('a summary file written by the Kotlin plugin is read, so feedback can be drafted for an implementation finished in PyCharm', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    const o = await h.impl.implement(plan.id);
    const file = path.join(
      h.base,
      '.acadus',
      'agent-jobs',
      `${o.record.agent.job_id}.summary.json`,
    );
    await writeFile(
      file,
      '{"summary":"Done in PyCharm","deviations":[],"assumptions_changed":["A"],"hard":[],"revised_statement":"New statement"}',
    );
    expect(await h.impl.loadSummary(plan.id)).toEqual({
      summary: 'Done in PyCharm',
      deviations: [],
      assumptionsChanged: ['A'],
      hard: [],
      revisedStatement: 'New statement',
    });
    await writeFile(file, 'not json');
    expect(await h.impl.loadSummary(plan.id)).toBeUndefined();
    await writeFile(file, '[1]');
    expect(await h.impl.loadSummary(plan.id)).toBeUndefined();
  });

  describe('starting', () => {
    it('only an approved plan is implemented', async () => {
      const h = await createHarness(temp);
      const plan = await h.approvedPlan();
      await h.plans.write({ ...plan, status: 'draft' });
      const e = await refused(() => h.impl.prepare(plan.id));
      expect(e.message).toBe(`Plan ${plan.id} is draft. Only an approved plan can be implemented.`);
      expect(h.agents.submitted).toEqual([]);
    });

    it('an uncommitted plan is refused unless Acadus may commit it', async () => {
      const h = await createHarness(temp);
      const plan = await h.approvedPlan({ commit: false });
      const e = await refused(() => h.impl.prepare(plan.id));
      expect(e.message).toContain('not committed');
      expect(await h.git().branchExists(`acadus/${plan.id}`)).toBe(false);
      const prepared = await h.impl.prepare(plan.id, true);
      expect(
        (
          await h.platform.fs.stat(
            path.join(prepared.worktree, '.acadus', 'plans', `${plan.id}.md`),
          )
        )?.type,
      ).toBe('file');
      const subject = await h
        .git()
        .run('log', '--format=%s', '-n', '1', prepared.record.base_commit);
      expect(subject.out.trim()).toBe(`Add plan ${plan.id}`);
    });

    it('a plan edited after it was committed counts as uncommitted', async () => {
      const h = await createHarness(temp);
      const plan = await h.approvedPlan();
      await h.plans.write({ ...plan, brief: 'Edited by hand after the commit.' });
      const e = await refused(() => h.impl.prepare(plan.id));
      expect(e.message).toContain('not committed as it is on disk');
    });

    it('a dirty project is a warning, not a refusal', async () => {
      const h = await createHarness(temp);
      const plan = await h.approvedPlan();
      await h.writeFile('scratch.txt', 'uncommitted\n');
      const o = await h.impl.implement(plan.id);
      expect(o.warnings.some((w) => w.includes('uncommitted'))).toBe(true);
      expect(o.warnings[0]).toMatch(
        /^1 file\(s\) in the project have uncommitted changes\. The branch starts from commit [0-9a-f]{10},/,
      );
      expect(o.done).toBe(true);
      expect(await h.platform.fs.stat(path.join(o.worktree, 'scratch.txt'))).toBeUndefined();
    });

    it('records and run logs do not count as dirty', async () => {
      const h = await createHarness(temp);
      const plan = await h.approvedPlan();
      await h.writeFile('.acadus/runs/probe-1.json', '{}\n');
      await h.writeFile('.acadus/agent-jobs/x.json', '{}\n');
      const prepared = await h.impl.prepare(plan.id);
      expect(prepared.warnings.filter((w) => w.includes('uncommitted'))).toEqual([]);
    });

    it('an existing branch is refused', async () => {
      const h = await createHarness(temp);
      const plan = await h.approvedPlan();
      await h.git().run('branch', `acadus/${plan.id}`);
      const e = await refused(() => h.impl.prepare(plan.id));
      expect(e.message).toContain('already exists');
      expect(h.agents.submitted).toEqual([]);
    });

    it('starting the same plan twice is refused with the branch message and leaves the first worktree alone', async () => {
      const h = await createHarness(temp);
      const plan = await h.approvedPlan();
      const first = await h.impl.prepare(plan.id);
      const e = await refused(() => h.impl.prepare(plan.id));
      expect(e.message).toBe(
        `The branch acadus/${plan.id} already exists, so this plan was implemented or started before. Review or delete that branch (and its worktree) before starting again.`,
      );
      expect((await h.platform.fs.stat(first.worktree))?.type).toBe('directory');
    });

    it('a missing worktree folder is created', async () => {
      const h = await createHarness(temp);
      const nested = path.join(h.scratch, 'does', 'not', 'exist', 'yet');
      await setting(h, 'acadus.implementation.worktreeRoot', nested);
      const plan = await h.approvedPlan();
      const o = await h.impl.implement(plan.id);
      expect((await h.platform.fs.stat(path.join(nested, plan.id)))?.type).toBe('directory');
      expect(o.done).toBe(true);
    });

    it('a worktree folder inside the project is refused', async () => {
      const h = await createHarness(temp);
      await setting(h, 'acadus.implementation.worktreeRoot', path.join(h.base, 'wt'));
      const e = await refused(async () => h.impl.prepare((await h.approvedPlan()).id));
      expect(e.message).toContain('inside the project');
      expect(e.message).toContain(path.join(h.base, 'wt'));
      expect(e.message).toContain('acadus.implementation.worktreeRoot');
    });

    it('a relative worktree folder is read from the project folder, so it is inside it', async () => {
      const h = await createHarness(temp);
      await setting(h, 'acadus.implementation.worktreeRoot', 'wt');
      expect(await h.impl.worktreeRoot()).toBe(path.join(h.base, 'wt'));
      const e = await refused(async () => h.impl.prepare((await h.approvedPlan()).id));
      expect(e.message).toContain('inside the project');
      await setting(h, 'acadus.implementation.worktreeRoot', '../outside');
      expect(await h.impl.worktreeRoot()).toBe(path.join(h.scratch, 'outside'));
    });

    it('the project folder itself is no worktree folder', async () => {
      const h = await createHarness(temp);
      await setting(h, 'acadus.implementation.worktreeRoot', h.base);
      const e = await refused(async () => h.impl.prepare((await h.approvedPlan()).id));
      expect(e.message).toContain('inside the project');
    });

    it('a folder next to the project whose name starts like the project is not inside it', async () => {
      const h = await createHarness(temp);
      await setting(h, 'acadus.implementation.worktreeRoot', `${h.base}-worktrees`);
      const prepared = await h.impl.prepare((await h.approvedPlan()).id);
      expect(prepared.worktree).toBe(path.join(`${h.base}-worktrees`, PLAN_ID));
    });

    it('a worktree folder that is a file is refused as not creatable', async () => {
      const h = await createHarness(temp);
      await writeFile(path.join(h.scratch, 'a-file'), 'x');
      await setting(h, 'acadus.implementation.worktreeRoot', path.join(h.scratch, 'a-file', 'sub'));
      const e = await refused(async () => h.impl.prepare((await h.approvedPlan()).id));
      expect(e.message).toContain('does not exist and could not be created');
    });

    it('an existing worktree path is refused', async () => {
      const h = await createHarness(temp);
      const plan = await h.approvedPlan();
      const wt = path.join(h.worktrees, plan.id);
      await mkdir(wt, { recursive: true });
      const e = await refused(() => h.impl.prepare(plan.id));
      expect(e.message).toBe(`${wt} already exists. Remove it or choose another worktree folder.`);
      expect(await h.git().branchExists(`acadus/${plan.id}`)).toBe(false);
    });

    it('the default worktree folder is beside the project', async () => {
      const h = await createHarness(temp);
      await setting(h, 'acadus.implementation.worktreeRoot', '');
      const root = await h.impl.worktreeRoot();
      const canonicalBase = await h.platform.fs.realpath(h.base);
      expect(path.basename(path.dirname(root))).toBe('.acadus-worktrees');
      expect(path.basename(root)).toBe(path.basename(canonicalBase));
      expect(path.dirname(path.dirname(root))).toBe(path.dirname(canonicalBase));
      expect(await h.impl.worktreePath(PLAN_ID)).toBe(path.join(root, PLAN_ID));
    });

    it('a worktree folder setting of only spaces counts as empty', async () => {
      const h = await createHarness(temp);
      await setting(h, 'acadus.implementation.worktreeRoot', '   ');
      expect(path.basename(path.dirname(await h.impl.worktreeRoot()))).toBe('.acadus-worktrees');
    });

    it('a project without commits is refused', async () => {
      const h = await createHarness(temp);
      const plan = await h.approvedPlan({ commit: false });
      const { rm } = await import('node:fs/promises');
      await rm(path.join(h.base, '.git'), { recursive: true, force: true });
      await h.platform.process.run({ argv: ['git', 'init', '-q'], cwd: h.base });
      const e = await refused(() => h.impl.prepare(plan.id));
      expect(e.message).toContain('no commits');
    });

    it('a project outside git is refused', async () => {
      const h = await createHarness(temp);
      const plan = await h.approvedPlan({ commit: false });
      const { rm } = await import('node:fs/promises');
      await rm(path.join(h.base, '.git'), { recursive: true, force: true });
      const e = await refused(() => h.impl.prepare(plan.id));
      // The scratch folder is in the system's temp directory, which is not inside another repository.
      expect(e.message).toContain('git repository');
    });

    it('an unknown plan is refused with the missing-plan text', async () => {
      const h = await createHarness(temp);
      const e = await refused(() => h.impl.prepare('plan-nope-abcdef'));
      expect(e.message).toBe('There is no plan plan-nope-abcdef in .acadus/plans/.');
    });

    it('a record that cannot be committed removes the worktree and the branch', async () => {
      const h = await createHarness(temp);
      const plan = await h.approvedPlan();
      // A pre-commit hook that always fails makes the record's commit fail.
      const hooks = path.join(h.base, '.git', 'hooks');
      await mkdir(hooks, { recursive: true });
      const hook = path.join(hooks, 'pre-commit');
      await writeFile(hook, '#!/bin/sh\necho blocked >&2\nexit 1\n');
      await chmod(hook, 0o755);
      if (!posix) return;
      const e = await refused(() => h.impl.prepare(plan.id));
      expect(e.message).toContain(
        'The implementation record could not be committed on the branch:',
      );
      expect(await h.git().branchExists(`acadus/${plan.id}`)).toBe(false);
      expect(await h.platform.fs.stat(path.join(h.worktrees, plan.id))).toBeUndefined();
    });

    it('a worktree that git cannot create is reported with the git error', async () => {
      const h = await createHarness(temp);
      const plan = await h.approvedPlan();
      // A branch name that is a prefix of the new one (acadus) makes `git worktree add -b acadus/<id>` fail.
      await h.git().run('branch', 'acadus');
      const e = await refused(() => h.impl.prepare(plan.id));
      expect(e.message).toMatch(/^The worktree could not be created: git worktree failed:/);
      expect(await h.platform.fs.stat(path.join(h.worktrees, plan.id))).toBeUndefined();
    });
  });

  describe('merge detection, records and review', () => {
    it('merge detection and review', async () => {
      const h = await createHarness(temp);
      const plan = await h.approvedPlan();
      const o = await h.impl.implement(plan.id);
      expect(await h.impl.isMerged(plan.id)).toBe(false);
      const tip = (await h.git().resolve(`acadus/${plan.id}`))!;
      const files = await h.git().changedFiles(o.record.base_commit, tip);
      expect(files.sort()).toEqual([
        '.acadus/implementations/' + o.record.id + '.json',
        '.acadus/manifest.yaml',
        'scripts/probe.py',
      ]);

      const merge = await h
        .git()
        .run(
          '-c',
          'user.useConfigOnly=false',
          'merge',
          '--no-ff',
          '-m',
          'Merge the probe',
          `acadus/${plan.id}`,
        );
      expect(merge.ok).toBe(true);
      expect(await h.impl.isMerged(plan.id)).toBe(true);
      expect((await h.plans.setStatus(plan.id, 'implemented')).status).toBe('implemented');
      expect((await h.plans.load(plan.id)).status).toBe('implemented');
    });

    it('a branch that is still at the commit it started from is not merged', async () => {
      const h = await createHarness(temp);
      const plan = await h.approvedPlan();
      const prepared = await h.impl.prepare(plan.id);
      // The running record's own commit is on the branch, so the tip differs from the base.
      expect(await h.impl.isMerged(plan.id)).toBe(false);
      const base = prepared.record.base_commit;
      // A record whose tip equals its base never reads as merged, even though the base is an ancestor of HEAD.
      await h.git().run('branch', '-f', `acadus/${plan.id}`, base);
      expect(await h.impl.isMerged(plan.id)).toBe(false);
    });

    it('a deleted branch falls back to the record head', async () => {
      const h = await createHarness(temp);
      const plan = await h.approvedPlan();
      const o = await h.impl.implement(plan.id);
      await h.git().run('merge', '--no-ff', '-m', 'Merge the probe', `acadus/${plan.id}`);
      await h.git(o.worktree).run('checkout', '-q', '--detach');
      await h.git().run('worktree', 'remove', '--force', o.worktree);
      await h.git().run('branch', '-D', `acadus/${plan.id}`);
      // The record in the project (merged from the branch) names the head commit.
      expect(await h.impl.isMerged(plan.id)).toBe(true);
    });

    it('an unknown plan is never merged', async () => {
      const h = await createHarness(temp);
      expect(await h.impl.isMerged('plan-other-abcdef')).toBe(false);
    });

    it('findRecord sees the newest record of a plan', async () => {
      const h = await createHarness(temp);
      const plan = await h.approvedPlan();
      const o = await h.impl.implement(plan.id);
      const found = await h.impl.findRecord(plan.id);
      expect(found?.record).toEqual(o.record);
      expect(found?.dir).toBe(o.worktree);
      expect(await h.impl.findRecord('plan-other-abcdef')).toBeUndefined();
    });

    it('findRecord prefers the newer of the worktree and the project copy', async () => {
      const h = await createHarness(temp);
      const plan = await h.approvedPlan();
      const o = await h.impl.implement(plan.id);
      const newer: ImplementationRecord = {
        ...o.record,
        id: 'impl-trust-probe-zzzzzz',
        created_at: '2999-01-01T00:00:00Z',
      };
      await h.platform.fs.writeFileAtomic(recordFile(h.base, newer.id), encodeRecord(newer));
      const found = await h.impl.findRecord(plan.id);
      expect(found?.record.id).toBe('impl-trust-probe-zzzzzz');
      expect(found?.dir).toBe(h.base);
    });

    it('schema check catches an invalid record', async () => {
      const h = await createHarness(temp);
      const o = await h.impl.implement((await h.approvedPlan()).id);
      const check = SchemaCheck.implementationRecord();
      const good = JSON.parse(encodeRecord(o.record)) as unknown;
      expect(check.validate(good)).toEqual([]);
      const noHead = JSON.parse(encodeRecord({ ...o.record, head_commit: null })) as unknown;
      expect(check.validate(noHead).length).toBeGreaterThan(0);
      const shortBase = JSON.parse(
        encodeRecord({ ...o.record, base_commit: o.record.base_commit.slice(0, 10) }),
      ) as unknown;
      expect(check.validate(shortBase).length).toBeGreaterThan(0);
    });

    it('records suggestions on the branch, once each, and commits them', async () => {
      const h = await createHarness(temp);
      const plan = await h.approvedPlan();
      const o = await h.impl.implement(plan.id);
      const updated = await h.impl.recordSuggestions(plan.id, ['p-1', 'p-2']);
      expect(updated.suggestions).toEqual(['p-1', 'p-2']);
      const again = await h.impl.recordSuggestions(plan.id, ['p-2', 'p-3']);
      expect(again.suggestions).toEqual(['p-1', 'p-2', 'p-3']);
      expect(again).toEqual({ ...o.record, suggestions: ['p-1', 'p-2', 'p-3'] });
      const committed = await h
        .git()
        .showFile(`acadus/${plan.id}`, `.acadus/implementations/${o.record.id}.json`);
      expect(decodeRecord(JSON.parse(committed!))?.suggestions).toEqual(['p-1', 'p-2', 'p-3']);
      const log = await h.git(o.worktree).run('log', '-1', '--format=%s');
      expect(log.out.trim()).toBe(`Record the suggestions filed for implementation ${o.record.id}`);
    });

    it('recording suggestions for a plan without a record says so', async () => {
      const h = await createHarness(temp);
      const e = await refused(() => h.impl.recordSuggestions('plan-other-abcdef', ['p']));
      expect(e.message).toBe('There is no implementation record for plan plan-other-abcdef.');
    });

    it('an empty GitWork over a path with spaces and non-ASCII letters still works', async () => {
      const h = await createHarness(temp, {});
      const odd = path.join(h.scratch, 'wörk tree 项目');
      await mkdir(odd, { recursive: true });
      await h.platform.process.run({ argv: ['git', 'init', '-q', '-b', 'main'], cwd: odd });
      expect(await new GitWork(h.platform.process, odd).isRepository()).toBe(true);
      expect(await new GitWork(h.platform.process, odd).head()).toBeUndefined();
    });
  });

  it('a cancelled run has the agent result of the layer', async () => {
    const h = await createHarness(temp);
    const result: AgentResult = { status: 'cancelled', text: '' };
    h.agents.behavior = () => result;
    const o = await h.impl.implement((await h.approvedPlan()).id);
    expect(o.agent).toBe(result);
    expect(o.done).toBe(false);
  });
});
