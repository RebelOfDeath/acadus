import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AgentEngineRegistryKey,
  CancellationTokenSource,
  type AgentJobRecord,
  operation,
} from '../../src';
import { AgentsOps, agentMessages } from '../../src/agents';
import { FakeAgentEngine } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';
import { IDEA_ID, SUMMARY_JSON, createHarness, type Harness } from './harness';

const temp = useTempProjects();

const planJson = JSON.stringify({
  title: 'Trust probe',
  brief: 'Build the probe.',
  approach: 'Add a script.',
  acceptance_criteria: [],
  smoke: { producer: 'probe' },
  out_of_scope: [],
});

async function jobRecords(h: Harness): Promise<AgentJobRecord[]> {
  const dir = path.join(h.base, '.acadus', 'agent-jobs');
  const names = (await readdir(dir)).filter(
    (n) => n.endsWith('.json') && !n.endsWith('.summary.json'),
  );
  return Promise.all(
    names
      .sort()
      .map(async (n) => JSON.parse(await readFile(path.join(dir, n), 'utf8')) as AgentJobRecord),
  );
}

describe('which feature submits which job (AGT-16, plan and implement)', () => {
  it('the plan job: role plan, completion, read only, a schema, ten minutes, template plan v1', async () => {
    const h = await createHarness(temp);
    h.agents.reply(planJson);
    await h.plans.planFromIdea(IDEA_ID);
    const { job, resolvedModel } = h.agents.engine.submitted[0]!;
    expect(job.role).toBe('plan');
    expect(job.kind).toBe('completion');
    expect(job.permissions?.profile).toBe('read-only');
    expect(job.workspace).toBeUndefined();
    expect(job.mcp ?? []).toEqual([]);
    expect(job.limits?.timeoutMs).toBe(10 * 60_000);
    expect(job.limits?.maxCostUsd ?? null).toBeNull();
    expect(job.promptTemplate).toEqual({ id: 'plan', version: 1 });
    expect(job.output?.type).toBe('json-schema');
    expect(job.systemPrompt ?? null).toBeNull();
    expect(resolvedModel).toBeNull();
    const [record] = await jobRecords(h);
    expect(record).toMatchObject({
      schema: 'acadus-agent-job/1',
      id: job.id,
      role: 'plan',
      kind: 'completion',
      engine: 'fake',
      permissionProfile: 'read-only',
      promptTemplateId: 'plan',
      promptTemplateVersion: 1,
      mcpServers: [],
      status: 'succeeded',
    });
  });

  it('the implement job: role implement, agentic, edit and run, the worktree, limits and template', async () => {
    const h = await createHarness(temp);
    h.kb.readOnlyMcp = true;
    await h.platform.settings.update('acadus.implementation.timeoutMinutes', 7, 'user');
    await h.platform.settings.update('acadus.implementation.maxCostUsd', 3.5, 'user');
    await h.platform.settings.update('acadus.implementation.mcp.exp', false, 'user');
    const plan = await h.approvedPlan();
    const o = await h.impl.implement(plan.id);
    const { job } = h.agents.engine.submitted[0]!;
    expect(job.role).toBe('implement');
    expect(job.kind).toBe('agentic');
    expect(job.permissions?.profile).toBe('edit-and-run');
    expect(job.workspace).toBe(o.worktree);
    expect(job.limits).toEqual({ timeoutMs: 7 * 60_000, maxCostUsd: 3.5 });
    expect(job.promptTemplate).toEqual({ id: 'implement', version: 1 });
    expect(job.output?.type === 'json-schema' && JSON.parse(job.output.schema)).toMatchObject({
      required: ['summary', 'deviations', 'assumptions_changed', 'hard'],
    });
    expect(job.systemPrompt).toContain(`plan ${plan.id}`);
    expect(job.mcp?.map((s) => s.name)).toEqual(['acadus-kb']);

    // The job record of the layer and the implementation record name the same job.
    const [record] = await jobRecords(h);
    expect(record).toMatchObject({
      id: o.record.agent.job_id,
      role: 'implement',
      kind: 'agentic',
      engine: 'fake',
      permissionProfile: 'edit-and-run',
      workspace: o.worktree,
      promptTemplateId: 'implement',
      mcpServers: ['acadus-kb'],
      status: 'succeeded',
    });
  });

  it('the implement job needs no skills, and no token reaches a record or a command line', async () => {
    const h = await createHarness(temp);
    h.platform.mcp.set({ url: 'http://127.0.0.1:4711/mcp', token: 'super-secret-token' });
    const o = await h.impl.implement((await h.approvedPlan()).id);
    const { job } = h.agents.engine.submitted[0]!;
    expect(job.needs ?? []).toEqual([]);
    expect(job.mcp?.[0]).toMatchObject({ name: 'acadus-ide', type: 'http' });
    expect(job.env).toMatchObject({ ACADUS_MCP_TOKEN: 'super-secret-token' });
    const dir = path.join(h.base, '.acadus', 'agent-jobs');
    for (const name of await readdir(dir)) {
      expect(await readFile(path.join(dir, name), 'utf8')).not.toContain('super-secret-token');
    }
    const recordText = await readFile(
      path.join(o.worktree, '.acadus', 'implementations', `${o.record.id}.json`),
      'utf8',
    );
    expect(recordText).not.toContain('super-secret-token');
  });

  it('the role row decides the engine and the model, and both go into the implementation record', async () => {
    const h = await createHarness(temp);
    await h.agents.setRow('implement', 'fake', 'big-model');
    const o = await h.impl.implement((await h.approvedPlan()).id);
    expect(h.agents.engine.submitted[0]?.resolvedModel).toBe('big-model');
    expect(o.record.agent).toEqual({
      job_id: o.record.agent.job_id,
      engine: 'fake',
      model: 'big-model',
    });
    expect((await jobRecords(h))[0]?.model).toBe('big-model');
  });

  it('an engine that only completes can plan and cannot implement', async () => {
    const h = await createHarness(temp);
    // The job carries the acadus-kb server (a fake here), so the engine also lacks MCP, whatever is installed.
    h.kb.readOnlyMcp = true;
    const chat = new FakeAgentEngine('chat', new Set(['completion']));
    chat.reply(planJson);
    h.workspace.get(AgentEngineRegistryKey).register(chat);
    await h.agents.setRow('plan', 'chat');
    await h.agents.setRow('implement', 'chat');

    const plan = await h.plans.planFromIdea(IDEA_ID);
    expect(plan.status).toBe('draft');
    expect(chat.submitted).toHaveLength(1);

    const approved = await h.approvedPlan();
    const o = await h.impl.implement(approved.id);
    expect(o.agent.error).toBe(
      agentMessages.missingCapabilities('chat', 'implement', 'agentic, mcp'),
    );
    expect(o.record.state).toBe('failed');
    expect(o.record.checks.find((c) => c.check === 'smoke-run')?.status).toBe('skipped');
    expect(chat.submitted).toHaveLength(1);
  });

  it('a role whose engine is not installed fails the implementation with that text and starts nothing', async () => {
    const h = await createHarness(temp);
    await h.agents.setRow('implement', 'gone');
    const o = await h.impl.implement((await h.approvedPlan()).id);
    expect(o.record.state).toBe('failed');
    expect(o.agent.error).toBe(agentMessages.engineNotInstalled('gone', 'implement', 'fake'));
    expect(h.agents.submitted).toEqual([]);
    expect(h.smokeCalls).toEqual([]);
  });

  it('a job that the engine cannot start (engine unavailable) says why and ends failed', async () => {
    const h = await createHarness(temp);
    h.agents.engine.fail('no login', { engineUnavailable: true });
    const o = await h.impl.implement((await h.approvedPlan()).id);
    expect(o.record.state).toBe('failed');
    expect(o.agent.error).toBe(agentMessages.engineUnavailable('fake', 'no login', 'implement'));
  });

  it('cancelling the operation cancels the job and marks the record abandoned', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    const source = new CancellationTokenSource();
    // The job says when it has started and written its file, so the test cancels at that moment however slow the
    // machine is. A fixed wait here let the test fail while the flow was still preparing, and the folder was then
    // removed under the flow that was still running.
    let started!: () => void;
    const hasStarted = new Promise<void>((resolve) => (started = resolve));
    h.agents.behavior = async (job) => {
      await writeFile(path.join(job.workspace!, 'partial.txt'), 'half done\n');
      started();
      return new Promise(() => undefined);
    };
    const pending = h.impl.implement(plan.id, false, operation({ token: source.token }));
    try {
      await Promise.race([
        hasStarted,
        pending.then(() => {
          throw new Error('the implementation ended before the job started');
        }),
      ]);
    } catch (error) {
      source.cancel();
      await pending.catch(() => undefined);
      throw error;
    }
    expect(h.agents.submitted).toHaveLength(1);
    source.cancel();
    const o = await pending;
    expect(h.agents.engine.cancelCount).toBe(1);
    expect(o.agent.status).toBe('cancelled');
    expect(o.record.state).toBe('abandoned');
    expect(o.record.checks).toEqual([]);
    expect(o.record.ended_at).not.toBeNull();
    expect(h.smokeCalls).toEqual([]);
    const record = (await jobRecords(h))[0];
    expect(record?.status).toBe('cancelled');
    // The half-done file stays in the worktree, uncommitted: nothing is cleaned up or committed for the person.
    expect(await h.git(o.worktree).dirtyPaths()).toContain('partial.txt');
  });

  it('a job that returns text that is not the summary shape is invalid output and keeps good work', async () => {
    const h = await createHarness(temp);
    h.agents.behavior = (job) =>
      h.agentWork(job.workspace!, { summary: '{"summary":"only this"}' });
    const o = await h.impl.implement((await h.approvedPlan()).id);
    expect(o.agent.status).toBe('invalid_output');
    expect(o.agent.error).toContain('The reply does not match the expected JSON shape');
    expect(o.record.state).toBe('done');
    expect(o.summary).toBeUndefined();
  });

  it('a summary inside a fenced block is accepted', async () => {
    const h = await createHarness(temp);
    h.agents.behavior = (job) =>
      h.agentWork(job.workspace!, {
        summary: `Done. Here is the summary:\n\`\`\`json\n${SUMMARY_JSON}\n\`\`\``,
      });
    const o = await h.impl.implement((await h.approvedPlan()).id);
    expect(o.agent.status).toBe('succeeded');
    expect(o.summary?.summary).toBe('Built the probe producer');
  });

  // Decision L1 (FIXED): `.summary.json` files are not job records and are not counted as unreadable.
  it('the jobs tool lists the plan and implement jobs and does not count the summary file as an unreadable record', async () => {
    const h = await createHarness(temp);
    h.agents.reply(planJson);
    await h.plans.planFromIdea(IDEA_ID);
    h.agents.behavior = (job) => h.agentWork(job.workspace!);
    const o = await h.impl.implement((await h.approvedPlan()).id);
    const summaryFile = path.join(
      h.base,
      '.acadus',
      'agent-jobs',
      `${o.record.agent.job_id}.summary.json`,
    );
    expect((await h.platform.fs.stat(summaryFile))?.type).toBe('file');
    const report = await new AgentsOps(h.workspace).jobs(null, null, 20);
    expect(report.unreadable).toBe(0);
    expect(report.jobs.map((j) => j.role).sort()).toEqual(['implement', 'plan']);
    expect((await new AgentsOps(h.workspace).jobs('implement', null, 20)).jobs[0]?.id).toBe(
      o.record.agent.job_id,
    );
  });
});
