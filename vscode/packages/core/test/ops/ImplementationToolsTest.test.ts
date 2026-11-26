import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { type AcadusWorkspace, type ServiceKey, createWorkspaceResolver } from '../../src';
import { ImplementationState, type ImplementationRecord } from '../../src/model/implementation';
import { findRunningImplementation } from '../../src/ops/implementationGuard';
import { McpSession, McpSessionKey } from '../../src/ops/McpSession';
import { Toolbox } from '../../src/ops/Toolbox';
import { TOOL_HANDLERS } from '../../src/ops/tools';
import { TOOL_SPECS } from '../../src/ops/toolSpecs';
import { encodeRecord } from '../../src/implementation';
import { useTempProjects } from '../../src/testing/vitest';
import { IDEA_ID, PLAN_ID, createHarness, type Harness } from '../implementation/harness';
import { expectResultShape } from './resultShape';

const temp = useTempProjects();

const NOT_ACADUS =
  'This project is not an Acadus project yet (no .acadus/ directory). Call acadus_initialize_project first.';

/** The workspace of the harness with the MCP session service added, which the toolbox needs. */
function withSession(workspace: AcadusWorkspace): AcadusWorkspace {
  const session = new McpSession();
  return {
    ...workspace,
    get: <T>(key: ServiceKey<T>): T =>
      key.id === McpSessionKey.id ? (session as T) : workspace.get(key),
    tryGet: <T>(key: ServiceKey<T>): T | undefined =>
      key.id === McpSessionKey.id ? (session as T) : workspace.tryGet(key),
  };
}

async function box(options: { brave?: boolean; commitPlan?: boolean } = {}) {
  const h = await createHarness(temp);
  const toolbox = new Toolbox({
    specs: TOOL_SPECS,
    handlers: TOOL_HANDLERS,
    resolver: createWorkspaceResolver(
      () => [withSession(h.workspace)],
      () => undefined,
    ),
    braveMode: () => options.brave === true,
  });
  return { h, toolbox, prompts: h.platform.prompts };
}

const confirms = (h: Harness) =>
  h.platform.prompts.calls
    .filter((c) => c.method === 'confirm')
    .map((c) => c.args as { title: string; message: string });

describe('ImplementationToolsTest: the plan and implementation tools through the toolbox', () => {
  it('acadus_plans lists plans, refuses an unknown status with the Kotlin text and asks nothing', async () => {
    const { h, toolbox } = await box();
    const plan = await h.approvedPlan();

    const listed = await toolbox.call('acadus_plans', {});
    expect(listed.isError).toBe(false);
    const parsed = JSON.parse(listed.text) as { plans: { id: string }[] };
    expectResultShape('acadus_plans', parsed);
    expect(parsed.plans.map((p) => p.id)).toEqual([plan.id]);

    expect(await toolbox.call('acadus_plans', { status: 'bogus' })).toEqual({
      text: "Unknown status 'bogus'. Use draft, approved, implemented, or abandoned.",
      isError: true,
    });
    expect(confirms(h)).toEqual([]);
  });

  it('acadus_approve_plan asks naming the plan; Deny leaves the draft, Allow approves', async () => {
    const { h, toolbox, prompts } = await box();
    const plan = await h.approvedPlan({ commit: false });
    await h.plans.write({ ...plan, status: 'draft', approvedAt: null, approvedBy: null });

    prompts.willConfirm(false);
    const denied = await toolbox.call('acadus_approve_plan', { planId: plan.id });
    expect(denied).toEqual({ text: 'The user declined: approve a plan.', isError: true });
    expect((await h.plans.load(plan.id)).status).toBe('draft');
    expect(confirms(h)[0]?.message).toContain(`approve plan ${plan.id}`);

    prompts.willConfirm(true);
    const allowed = await toolbox.call('acadus_approve_plan', { planId: plan.id });
    expect(allowed.isError).toBe(false);
    expectResultShape('acadus_approve_plan', JSON.parse(allowed.text));
    expect((await h.plans.load(plan.id)).status).toBe('approved');
  });

  it('an unknown plan id is refused before anything is asked, with the plan text', async () => {
    const { h, toolbox } = await box();
    const outcome = await toolbox.call('acadus_approve_plan', { planId: 'plan-nope-abcdef' });
    expect(outcome).toEqual({
      text: 'There is no plan plan-nope-abcdef in .acadus/plans/.',
      isError: true,
    });
    expect(confirms(h)).toEqual([]);
  });

  it('acadus_plan_idea runs under a progress title and asks nothing', async () => {
    const { h, toolbox, prompts } = await box();
    h.agents.reply(
      JSON.stringify({
        title: 'Probe',
        brief: 'b',
        approach: 'a',
        acceptance_criteria: [],
        smoke: { producer: 'probe' },
        out_of_scope: [],
      }),
    );
    const outcome = await toolbox.call('acadus_plan_idea', { ideaId: IDEA_ID });
    expect(outcome.isError).toBe(false);
    expectResultShape('acadus_plan_idea', JSON.parse(outcome.text));
    expect(prompts.progress[0]?.options.title).toBe('Acadus: planning an idea');
    expect(confirms(h)).toEqual([]);
  });

  it('acadus_implement_plan asks with the branch and the worktree; Deny creates nothing, Allow implements', async () => {
    const { h, toolbox, prompts } = await box();
    const plan = await h.approvedPlan();

    prompts.willConfirm(false);
    expect(await toolbox.call('acadus_implement_plan', { planId: plan.id })).toEqual({
      text: 'The user declined: implement a plan.',
      isError: true,
    });
    expect(await h.git().branchExists(`acadus/${plan.id}`)).toBe(false);
    const asked = confirms(h)[0];
    expect(asked?.message).toContain(`the branch acadus/${plan.id}`);
    expect(asked?.message).toContain(`in a worktree at ${await h.impl.worktreePath(plan.id)}`);

    prompts.willConfirm(true);
    const outcome = await toolbox.call('acadus_implement_plan', { planId: plan.id });
    expect(outcome.isError).toBe(false);
    const info = JSON.parse(outcome.text) as { state: string };
    expectResultShape('acadus_implement_plan', info);
    expect(info.state).toBe('done');
    expect(prompts.progress.at(-1)?.options.title).toBe('Acadus: implementing a plan');
  });

  it('acadus_implement_plan commits an uncommitted plan only with commitPlan', async () => {
    const { h, toolbox } = await box({ brave: true });
    const plan = await h.approvedPlan({ commit: false });
    const refused = await toolbox.call('acadus_implement_plan', { planId: plan.id });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('is not committed as it is on disk');
    const ok = await toolbox.call('acadus_implement_plan', { planId: plan.id, commitPlan: true });
    expect(ok.isError).toBe(false);
  });

  it('acadus_implementation_feedback only previews without confirm, and files after Allow with confirm', async () => {
    const { h, toolbox, prompts } = await box();
    const plan = await h.approvedPlan();
    await h.impl.implement(plan.id);

    const preview = await toolbox.call('acadus_implementation_feedback', { planId: plan.id });
    expect(preview.isError).toBe(false);
    const previewInfo = JSON.parse(preview.text) as {
      filed: boolean;
      message: string;
      drafts: unknown[];
    };
    expectResultShape('acadus_implementation_feedback', previewInfo);
    expect(previewInfo.filed).toBe(false);
    expect(previewInfo.message).toBe(
      'Preview only. Call again with confirm true to file 2 proposal(s).',
    );
    expect(previewInfo.drafts).toHaveLength(2);
    expect(confirms(h)).toEqual([]);
    expect(h.kb.proposals).toEqual([]);

    prompts.willConfirm(false);
    const denied = await toolbox.call('acadus_implementation_feedback', {
      planId: plan.id,
      confirm: true,
    });
    expect(denied.text).toBe('The user declined: file proposals in the knowledge base.');
    expect(h.kb.proposals).toEqual([]);
    expect(confirms(h)[0]?.message).toContain(`file 2 proposal(s) for plan ${plan.id}`);
    expect(confirms(h)[0]?.message).toContain(
      '- ideation-suggest: Latency matters less than expected',
    );
    expect(confirms(h)[0]?.message).toContain('the idea is not changed.');

    prompts.willConfirm(true);
    const filed = await toolbox.call('acadus_implementation_feedback', {
      planId: plan.id,
      confirm: true,
    });
    const filedInfo = JSON.parse(filed.text) as {
      filed: boolean;
      message: string;
      proposalIds: string[];
    };
    expectResultShape('acadus_implementation_feedback', filedInfo);
    expect(filedInfo.filed).toBe(true);
    expect(filedInfo.message).toBe('Filed 2 proposal(s).');
    expect(filedInfo.proposalIds).toHaveLength(2);
    expect(h.kb.proposals).toHaveLength(2);
    expect((await h.impl.findRecord(plan.id))?.record.suggestions).toEqual(filedInfo.proposalIds);
  });

  it('acadus_implementation_feedback with nothing to file says so and asks nothing, even with confirm', async () => {
    const { h, toolbox } = await box();
    const plan = await h.approvedPlan();
    h.agents.behavior = (job) =>
      h.agentWork(job.workspace!, {
        summary: JSON.stringify({
          summary: 'Done',
          deviations: [],
          assumptions_changed: [],
          hard: [],
          revised_statement: '',
        }),
      });
    await h.impl.implement(plan.id);
    const outcome = await toolbox.call('acadus_implementation_feedback', {
      planId: plan.id,
      confirm: true,
    });
    expect(JSON.parse(outcome.text)).toEqual({
      filed: false,
      message: 'There is nothing to file.',
      drafts: [],
      proposalIds: [],
    });
    expect(confirms(h)).toEqual([]);
  });

  it('acadus_implementation_feedback without a summary refuses with the Kotlin text', async () => {
    const { h, toolbox } = await box();
    const plan = await h.approvedPlan();
    const outcome = await toolbox.call('acadus_implementation_feedback', { planId: plan.id });
    expect(outcome.text).toBe(
      `Plan ${plan.id} has no implementation summary to draft proposals from.`,
    );
  });

  it('acadus_review_implementation and acadus_mark_plan_implemented follow the merge rule', async () => {
    const { h, toolbox } = await box();
    const plan = await h.approvedPlan();
    await h.impl.implement(plan.id);

    const review = await toolbox.call('acadus_review_implementation', { planId: plan.id });
    expectResultShape('acadus_review_implementation', JSON.parse(review.text));
    expect(JSON.parse(review.text)).toMatchObject({ merged: false, branch: `acadus/${plan.id}` });

    const refused = await toolbox.call('acadus_mark_plan_implemented', { planId: plan.id });
    expect(refused).toEqual({
      text: `The branch of plan ${plan.id} is not merged into the current branch. Merge it first, or pass force to mark the plan implemented anyway.`,
      isError: true,
    });
    const forced = await toolbox.call('acadus_mark_plan_implemented', {
      planId: plan.id,
      force: true,
    });
    expectResultShape('acadus_mark_plan_implemented', JSON.parse(forced.text));
    expect(JSON.parse(forced.text)).toEqual({
      plan: plan.id,
      status: 'implemented',
      merged: false,
    });
  });

  it('every tool refuses a folder that is not an Acadus project with the standard text', async () => {
    const { h, toolbox } = await box({ brave: true });
    await rm(path.join(h.base, '.acadus'), { recursive: true, force: true });
    for (const [tool, args] of [
      ['acadus_plan_idea', { ideaId: IDEA_ID }],
      ['acadus_plans', {}],
      ['acadus_approve_plan', { planId: PLAN_ID }],
      ['acadus_implement_plan', { planId: PLAN_ID }],
      ['acadus_implementation_feedback', { planId: PLAN_ID }],
      ['acadus_review_implementation', { planId: PLAN_ID }],
      ['acadus_mark_plan_implemented', { planId: PLAN_ID }],
    ] as const) {
      const outcome = await toolbox.call(tool, args);
      expect(outcome, tool).toEqual({ text: NOT_ACADUS, isError: true });
    }
  });
});

describe('acadus_implement_plan guard: an implement agent cannot start another implementation', () => {
  const REFUSAL =
    /An implement agent is already running for this project \(plan plan-trust-probe-m4n8r1, record impl-[a-z0-9-]+\)/;

  it('refuses the call that the running agent makes, and runs the same call after the job ended', async () => {
    const { h, toolbox, prompts } = await box();
    const plan = await h.approvedPlan();
    const inside: { text: string; isError: boolean }[] = [];
    h.agents.behavior = async (job) => {
      // The implement agent calls the tool through the MCP server while its job runs.
      inside.push(await toolbox.call('acadus_implement_plan', { planId: plan.id }));
      return h.agentWork(job.workspace!);
    };

    const outcome = await h.ops.implement(plan.id);

    expect(outcome.state).toBe('done');
    expect(inside).toHaveLength(1);
    expect(inside[0]?.isError).toBe(true);
    expect(inside[0]?.text).toMatch(REFUSAL);
    expect(inside[0]?.text).toContain(
      'acadus_implement_plan is refused while an implementation is running',
    );
    // Refused before any question, so the user is not asked about something that cannot run.
    expect(confirms(h)).toEqual([]);
    expect(prompts.progress).toEqual([]);
    expect(await findRunningImplementation(h.workspace)).toBeUndefined();
  });

  it('detects a prepared job with a running record, and not a finished or stale one', async () => {
    const { h } = await box();
    const plan = await h.approvedPlan();
    expect(await findRunningImplementation(h.workspace)).toBeUndefined();

    const prepared = await h.impl.prepare(plan.id);
    const found = await findRunningImplementation(h.workspace);
    expect(found?.id).toBe(prepared.record.id);
    expect(found?.state).toBe(ImplementationState.RUNNING);

    // The job's own record exists: the job has ended, even if the final record was never written.
    const jobFile = path.join(
      h.base,
      '.acadus',
      'agent-jobs',
      `${prepared.record.agent.job_id}.json`,
    );
    await mkdir(path.dirname(jobFile), { recursive: true });
    await writeFile(jobFile, '{}');
    expect(await findRunningImplementation(h.workspace)).toBeUndefined();
    await rm(jobFile);
    expect(await findRunningImplementation(h.workspace)).toBeDefined();

    // A record from a job that died long ago does not block anything.
    const recordFile = path.join(
      prepared.worktree,
      '.acadus',
      'implementations',
      `${prepared.record.id}.json`,
    );
    const old: ImplementationRecord = { ...prepared.record, created_at: '2020-01-01T00:00:00Z' };
    await writeFile(recordFile, encodeRecord(old));
    expect(await findRunningImplementation(h.workspace)).toBeUndefined();

    // A finished record never blocks.
    const done: ImplementationRecord = { ...prepared.record, state: 'done' };
    await writeFile(recordFile, encodeRecord(done));
    expect(await findRunningImplementation(h.workspace)).toBeUndefined();
    expect(await readFile(recordFile, 'utf8')).toContain('"state": "done"');
  });

  it('is not triggered by a project without worktrees or by a failed implementation', async () => {
    const { h, toolbox } = await box({ brave: true });
    const plan = await h.approvedPlan();
    expect(await findRunningImplementation(h.workspace)).toBeUndefined();
    h.agents.behavior = () => ({ status: 'failed', text: '', error: 'no luck' });
    const failed = await h.ops.implement(plan.id);
    expect(failed.state).not.toBe('running');
    expect(await findRunningImplementation(h.workspace)).toBeUndefined();
    const again = await toolbox.call('acadus_implement_plan', { planId: plan.id });
    expect(again.text).not.toMatch(REFUSAL);
  });

  it('a running record of the worktree folder does not block when its worktree folder is missing', async () => {
    const { h } = await box();
    await rm(h.worktrees, { recursive: true, force: true });
    expect(await findRunningImplementation(h.workspace)).toBeUndefined();
  });
});
