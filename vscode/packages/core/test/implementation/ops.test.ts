import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ToolError } from '../../src';
import { useTempProjects } from '../../src/testing/vitest';
import { IDEA_ID, PLAN_ID, SUMMARY_JSON, createHarness } from './harness';

const temp = useTempProjects();

async function toolError(block: () => Promise<unknown>): Promise<ToolError> {
  try {
    await block();
  } catch (error) {
    if (error instanceof ToolError) return error;
    throw error;
  }
  throw new Error('expected a ToolError');
}

describe('implementation operations (the tools of agents)', () => {
  it('feedback preview needs a summary and files nothing', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    const e = await toolError(() => h.ops.feedbackPreview(plan.id));
    expect(e.message).toBe(
      `Plan ${plan.id} has no implementation summary to draft proposals from.`,
    );
    await h.impl.implement(plan.id);
    const drafts = await h.ops.feedbackPreview(plan.id);
    expect(drafts).toHaveLength(2);
    const info = h.ops.draftInfo(drafts[0]!);
    expect(info).toMatchObject({
      kind: 'ideation-suggest',
      ideaId: IDEA_ID,
      type: 'assumption',
      label: 'Latency matters less than expected',
      statement: 'Latency matters less than expected',
    });
    expect(info.rationale).toContain(PLAN_ID);
    expect(h.kb.proposals).toEqual([]);
  });

  it('the preview of an unknown plan is a tool error', async () => {
    const h = await createHarness(temp);
    const e = await toolError(() => h.ops.feedbackPreview('plan-nope-abcdef'));
    expect(e.message).toBe('There is no plan plan-nope-abcdef in .acadus/plans/.');
  });

  it('approve tool: the confirmation text names the plan, and approval changes the file only when asked', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan({ commit: false });
    await h.plans.write({ ...plan, status: 'draft', approvedAt: null, approvedBy: null });
    const details = await h.ops.approveDetails(plan.id);
    expect(details).toContain(plan.id);
    expect(details.toLowerCase()).toContain('approving');
    expect(details).toContain(`for ${IDEA_ID}@2`);
    expect(details).toContain('Smoke run: probe.');
    expect((await h.plans.load(plan.id)).status).toBe('draft');
    const info = await h.ops.approve(plan.id);
    expect(info.status).toBe('approved');
    expect(info.approvedBy).not.toBeNull();
    expect((await h.plans.load(plan.id)).status).toBe('approved');
  });

  it('approving a plan that cannot be approved is a tool error with the plan text', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan({ commit: false });
    await h.plans.write({ ...plan, status: 'implemented' });
    const e = await toolError(() => h.ops.approve(plan.id));
    expect(e.message).toBe(`Plan ${plan.id} is implemented; only a draft can be approved.`);
  });

  it('lists plans by status and refuses an unknown status', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    expect((await h.ops.listPlans('approved')).plans.map((p) => p.id)).toEqual([plan.id]);
    expect((await h.ops.listPlans('draft')).plans).toEqual([]);
    expect((await h.ops.listPlans('  ')).plans).toHaveLength(1);
    expect((await h.ops.listPlans()).plans[0]).toEqual({
      id: plan.id,
      path: `.acadus/plans/${plan.id}.md`,
      idea: IDEA_ID,
      ideaVersion: 2,
      status: 'approved',
      title: 'Trust probe',
      approvedBy: 'tester',
      smoke: { producer: 'probe', target: null, params: { n: '5' } },
      acceptanceCriteria: plan.acceptanceCriteria,
    });
    const e = await toolError(() => h.ops.listPlans('bogus'));
    expect(e.message).toBe(
      "Unknown status 'bogus'. Use draft, approved, implemented, or abandoned.",
    );
  });

  it('list plans and mark implemented, with the merge rule', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    await h.impl.implement(plan.id);
    const refusal = await toolError(() => h.ops.markImplemented(plan.id, false));
    expect(refusal.message).toBe(
      `The branch of plan ${plan.id} is not merged into the current branch. Merge it first, or pass force to mark the plan implemented anyway.`,
    );
    expect((await h.plans.load(plan.id)).status).toBe('approved');
    const review = await h.ops.review(plan.id);
    expect(review.merged).toBe(false);
    expect(review.changedFiles).toContain('scripts/probe.py');
    expect(review.changedFiles).toContain('.acadus/manifest.yaml');
    expect(review.branch).toBe(`acadus/${plan.id}`);
    expect(review.commits.map((c) => c.split('\t')[1])).toEqual([
      expect.stringContaining('Record the outcome of implementation'),
      'Declare the probe producer',
      'Add the probe script',
      expect.stringContaining('Start implementation'),
    ]);
    expect(review.tip).toBe(await h.git().resolve(`acadus/${plan.id}`));
    expect(await h.ops.markImplemented(plan.id, true)).toEqual({
      plan: plan.id,
      status: 'implemented',
      merged: false,
    });
  });

  it('mark implemented without force works after a merge', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    await h.impl.implement(plan.id);
    await h.git().run('merge', '--no-ff', '-m', 'Merge', `acadus/${plan.id}`);
    expect((await h.ops.review(plan.id)).merged).toBe(true);
    expect(await h.ops.markImplemented(plan.id)).toEqual({
      plan: plan.id,
      status: 'implemented',
      merged: true,
    });
  });

  it('review without a record, and with a record whose branch is gone', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    const none = await toolError(() => h.ops.review(plan.id));
    expect(none.message).toBe(`There is no implementation record for plan ${plan.id}.`);
    const o = await h.impl.implement(plan.id);
    await h.git().run('worktree', 'remove', '--force', o.worktree);
    await h.git().run('branch', '-D', `acadus/${plan.id}`);
    // The record was only in the worktree, which is gone with the branch.
    const gone = await toolError(() => h.ops.review(plan.id));
    expect(gone.message).toBe(`There is no implementation record for plan ${plan.id}.`);
  });

  it('implement returns the record, the checks and the summary', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    const info = await h.ops.implement(plan.id);
    expect(info).toMatchObject({
      plan: plan.id,
      state: 'done',
      branch: `acadus/${plan.id}`,
      producers: ['probe'],
      summary: 'Built the probe producer',
      deviations: ['Used a smaller sample'],
      assumptionsChanged: ['Latency matters less than expected'],
      hard: ['The CSV has no header row'],
    });
    expect(info.checks.map((c) => c.check)).toEqual([
      'manifest-valid',
      'producer-declares-tests',
      'smoke-run',
    ]);
    expect(info.worktree).toBe(await h.impl.worktreePath(plan.id));
    expect(info.warnings.some((w) => w.includes('acadus-kb'))).toBe(true);
  });

  it('the implement confirmation names the branch and the worktree', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    const details = await h.ops.implementDetails(plan.id);
    expect(details).toContain(`the branch acadus/${plan.id}`);
    expect(details).toContain(`in a worktree at ${await h.impl.worktreePath(plan.id)}`);
    expect(details).toContain('Nothing is pushed or merged.');
  });

  it('an implementation that is refused is a tool error with the reason', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan({ commit: false });
    const e = await toolError(() => h.ops.implement(plan.id));
    expect(e.message).toContain('is not committed as it is on disk');
    const ok = await h.ops.implement(plan.id, true);
    expect(ok.state).toBe('done');
  });

  it('plan idea returns the plan; a missing idea is a tool error', async () => {
    const h = await createHarness(temp);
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
    const info = await h.ops.planIdea(IDEA_ID);
    expect(info.status).toBe('draft');
    expect(info.idea).toBe(IDEA_ID);
    expect(info.path).toMatch(/^\.acadus\/plans\/plan-probe-[a-z0-9]{6}\.md$/);
    const e = await toolError(() => h.ops.planIdea('idea-missing-abcdef'));
    expect(e.message).toContain('was not found in the knowledge base');
  });

  it('every operation refuses a folder that is not an Acadus project', async () => {
    const h = await createHarness(temp);
    await rm(path.join(h.base, '.acadus'), { recursive: true, force: true });
    const text =
      'This project is not an Acadus project yet (no .acadus/ directory). Call acadus_initialize_project first.';
    for (const call of [
      () => h.ops.planIdea(IDEA_ID),
      () => h.ops.listPlans(),
      () => h.ops.approveDetails(PLAN_ID),
      () => h.ops.approve(PLAN_ID),
      () => h.ops.implementDetails(PLAN_ID),
      () => h.ops.implement(PLAN_ID),
      () => h.ops.feedbackPreview(PLAN_ID),
      () => h.ops.review(PLAN_ID),
      () => h.ops.markImplemented(PLAN_ID),
    ]) {
      expect((await toolError(call)).message).toBe(text);
    }
    await mkdir(path.join(h.base, '.acadus'));
    expect((await h.ops.listPlans()).plans).toEqual([]);
  });

  it('a git failure while reviewing a plan is not swallowed into silence', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    const o = await h.impl.implement(plan.id);
    // A base commit that git does not know makes the log and the diff fail; both lists come back empty.
    const { writeFile } = await import('node:fs/promises');
    const file = path.join(o.worktree, '.acadus', 'implementations', `${o.record.id}.json`);
    const { readFile } = await import('node:fs/promises');
    await writeFile(
      file,
      (await readFile(file, 'utf8')).replace(o.record.base_commit, 'f'.repeat(40)),
    );
    const review = await h.ops.review(plan.id);
    expect(review.commits).toEqual([]);
    expect(review.changedFiles).toEqual([]);
  });

  it('the summary the tool reads is the one saved for the plan', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    h.agents.behavior = (job) =>
      h.agentWork(job.workspace!, {
        summary: SUMMARY_JSON.replace('Built the probe producer', 'Second run'),
      });
    await h.impl.implement(plan.id);
    expect((await h.impl.loadSummary(plan.id))?.summary).toBe('Second run');
  });
});
