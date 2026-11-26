import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  GitWork,
  type KbIdeaRow,
  type NotifyOptions,
  type ProposalDraft,
  type ReviewRequest,
  encodeRecord,
  osUserName,
  planPath,
} from '@acadus/core';
import { useTempProjects } from '@acadus/core/testing/vitest';
import {
  IDEA_ID,
  PLAN_ID,
  SUMMARY_JSON,
  type Harness,
  createHarness,
} from '../../../../core/test/implementation/harness';
import { waitUntil } from '../kb/support';
import {
  MergedOffer,
  approvePlan,
  choosePlan,
  fileFeedback,
  implementPlan,
  markImplemented,
  outcomeText,
  planFromIdea,
  reviewImplementation,
  type ImplementationFlowEnvironment,
} from '../../../src/implementation/flows';

const temp = useTempProjects();
const TITLE = 'Acadus implementation: ';

const planJson = JSON.stringify({
  title: 'Trust calibration probe',
  brief: 'Build a probe that compares calibration with and without uncertainty.',
  approach: '1. Add scripts/probe.py.\n2. Declare the producer.',
  acceptance_criteria: ['The probe writes out/m.json'],
  smoke: { producer: 'probe', params: { n: '5' } },
  out_of_scope: ['Changing the manuscript'],
});

interface Recorded extends ImplementationFlowEnvironment {
  opened: string[];
  forms: { plan: string; drafts: readonly ProposalDraft[] }[];
  reviews: ReviewRequest[];
  ideas: KbIdeaRow[] | Error;
  /** What the feedback form answers. */
  keep: (drafts: readonly ProposalDraft[]) => readonly ProposalDraft[] | undefined;
}

function environment(h: Harness): Recorded {
  const env: Recorded = {
    workspace: h.workspace,
    opened: [],
    forms: [],
    reviews: [],
    ideas: [
      { id: IDEA_ID, title: 'Trust probe', type: 'hypothesis', status: 'active', version: 2 },
    ],
    keep: () => undefined,
    listIdeas: () =>
      env.ideas instanceof Error ? Promise.reject(env.ideas) : Promise.resolve(env.ideas),
    openFile: (file) => void env.opened.push(file),
    feedbackForm: (plan, drafts) => {
      env.forms.push({ plan: plan.id, drafts });
      return Promise.resolve(env.keep(drafts));
    },
    showReview: (request) => {
      env.reviews.push(request);
      return Promise.resolve(undefined);
    },
  };
  return env;
}

async function harness(): Promise<{
  h: Harness;
  env: Recorded;
  prompts: Harness['platform']['prompts'];
}> {
  const h = await createHarness(temp);
  h.platform.prompts.lenient();
  return { h, env: environment(h), prompts: h.platform.prompts };
}

const messages = (prompts: Harness['platform']['prompts']): string[] =>
  prompts.callsOf('notify').map((c) => (c.args as NotifyOptions).message);
const notice = (prompts: Harness['platform']['prompts'], index = -1): NotifyOptions =>
  prompts.callsOf('notify').at(index)?.args as NotifyOptions;

async function merge(h: Harness, planId: string): Promise<void> {
  const result = await h
    .git()
    .run(
      '-c',
      'user.useConfigOnly=false',
      'merge',
      '--no-ff',
      '-m',
      'Merge the probe',
      `acadus/${planId}`,
    );
  expect(result.ok).toBe(true);
}

describe('Plan from Idea (IMP-05)', () => {
  it('drafts a plan for the idea, opens the file and says what to do next', async () => {
    const { h, env, prompts } = await harness();
    h.agents.reply(planJson);

    await planFromIdea(env, IDEA_ID);

    const plan = (await h.plans.list())[0]!;
    expect(plan.status).toBe('draft');
    expect(env.opened).toEqual([path.join(h.base, planPath(plan.id))]);
    expect(messages(prompts)).toEqual([
      `${TITLE}Drafted plan ${plan.id} for ${IDEA_ID}@2. Edit it, then approve it.`,
    ]);
    expect(prompts.progress[0]?.options).toEqual({
      title: `Planning ${IDEA_ID}`,
      cancellable: true,
    });
  });

  it('lists the ideas with their type, status and version, and plans the chosen one', async () => {
    const { h, env, prompts } = await harness();
    h.agents.reply(planJson);
    prompts.willPick((items) => (items as { value: KbIdeaRow }[])[0]?.value);

    await planFromIdea(env);

    const items = prompts.callsOf('pick')[0]?.args as { label: string; description: string }[];
    expect(items).toEqual([
      expect.objectContaining({ label: 'Trust probe', description: 'hypothesis, active, v2' }),
    ]);
    expect(prompts.progress.map((p) => p.options.title)).toEqual([
      'Listing ideas',
      `Planning ${IDEA_ID}`,
    ]);
    expect(env.opened).toHaveLength(1);
  });

  it('shows the id of an idea without a title', async () => {
    const { env, prompts } = await harness();
    env.ideas = [
      { id: 'idea-b-abcdef', title: '  ', type: 'question', status: 'draft', version: 1 },
    ];
    await planFromIdea(env);
    const items = prompts.callsOf('pick')[0]?.args as { label: string }[];
    expect(items[0]?.label).toBe('idea-b-abcdef');
  });

  it('says the knowledge base has no ideas yet', async () => {
    const { env, prompts } = await harness();
    env.ideas = [];
    await planFromIdea(env);
    expect(messages(prompts)).toEqual([
      `${TITLE}The knowledge base has no ideas yet. Record one with \`acadus-kb ideation new\` or in the Ideas view.`,
    ]);
    expect(prompts.callsOf('pick')).toEqual([]);
  });

  it('plans nothing when the chooser is dismissed', async () => {
    const { h, env, prompts } = await harness();
    prompts.willPick(undefined);
    await planFromIdea(env);
    expect(await h.plans.list()).toEqual([]);
  });

  it('shows a listing failure and a planning failure as errors', async () => {
    const { h, env, prompts } = await harness();
    env.ideas = new Error('Listing ideas failed: no ideation');
    await planFromIdea(env);
    expect(notice(prompts)).toMatchObject({
      level: 'error',
      message: `${TITLE}Listing ideas failed: no ideation`,
    });

    h.kb.problem = undefined;
    await planFromIdea(env, 'idea-missing-abcdef');
    expect(notice(prompts).level).toBe('error');
    expect(notice(prompts).message).toContain('no idea idea-missing-abcdef');
    expect(await h.plans.list()).toEqual([]);
  });

  it('stays silent when the person cancels', async () => {
    const { h, env, prompts } = await harness();
    h.agents.behavior = () => {
      prompts.progress.at(-1)?.cancel();
      return { status: 'cancelled', text: '', error: 'cancelled' };
    };
    await planFromIdea(env, IDEA_ID);
    expect(messages(prompts).filter((m) => m.startsWith(TITLE))).toHaveLength(
      messages(prompts).length,
    );
    expect(env.opened).toEqual([]);
  });
});

describe('Approve Plan (IMP-07)', () => {
  it('asks with the approver and what an approval means, then approves and says how to go on', async () => {
    const { h, env, prompts } = await harness();
    const plan = await h.approvedPlan();
    await h.plans.setStatus(plan.id, 'draft');
    prompts.willConfirm(true);

    expect(await approvePlan(env, plan.id)).toBe(true);

    const confirm = prompts.callsOf('confirm')[0]?.args as { title: string; message: string };
    expect(confirm.title).toBe('Approve plan');
    expect(confirm.message).toBe(
      `Approve plan ${plan.id} for ${IDEA_ID}@2, as ${osUserName() ?? 'unknown'}?\nAn agent will build exactly what it says.`,
    );
    const approved = await h.plans.load(plan.id);
    expect(approved.status).toBe('approved');
    expect(approved.approvedBy).toBe(osUserName() ?? 'unknown');
    expect(messages(prompts)).toEqual([
      `${TITLE}Plan ${plan.id} is approved. Use Implement plan to start the agent.`,
    ]);
  });

  it('changes nothing when the person says no', async () => {
    const { h, env, prompts } = await harness();
    const plan = await h.approvedPlan();
    await h.plans.setStatus(plan.id, 'draft');
    prompts.willConfirm(false);
    expect(await approvePlan(env, plan.id)).toBe(false);
    expect((await h.plans.load(plan.id)).status).toBe('draft');
    expect(messages(prompts)).toEqual([]);
  });

  it('reports a plan that is not there, and a refusal of the service, as errors', async () => {
    const { h, env, prompts } = await harness();
    expect(await approvePlan(env, 'plan-gone-abcdef')).toBe(false);
    expect(notice(prompts).level).toBe('error');
    expect(prompts.callsOf('confirm')).toEqual([]);

    const plan = await h.approvedPlan();
    prompts.willConfirm(true);
    // An implemented plan cannot be approved: the service refuses and says why.
    await h.plans.setStatus(plan.id, 'implemented');
    expect(await approvePlan(env, plan.id)).toBe(false);
    expect(notice(prompts)).toMatchObject({
      level: 'error',
      message: `${TITLE}Plan ${plan.id} is implemented; only a draft can be approved.`,
    });
  });
});

describe('choosing a plan (IMP-07)', () => {
  it('warns when no plan has the wanted status, naming the status', async () => {
    const { env, prompts } = await harness();
    expect(await choosePlan(env, 'draft', 'Approve plan')).toBeUndefined();
    expect(await choosePlan(env, undefined, 'Review')).toBeUndefined();
    expect(prompts.callsOf('notify').map((c) => c.args)).toEqual([
      { level: 'warning', message: `${TITLE}There is no draft plan in .acadus/plans/.` },
      {
        level: 'warning',
        message: `${TITLE}There is no implemented or started plan in .acadus/plans/.`,
      },
    ]);
  });

  it('takes the only plan without asking, and asks among several with the title as description', async () => {
    const { h, env, prompts } = await harness();
    const plan = await h.approvedPlan();
    expect((await choosePlan(env, 'approved', 'Implement plan'))?.id).toBe(plan.id);
    expect(prompts.callsOf('pick')).toEqual([]);

    await h.plans.write({ ...plan, id: 'plan-other-abc123', title: 'Another plan' });
    prompts.willPick((items) => (items as { value: { id: string } }[])[1]?.value);
    const chosen = await choosePlan(env, 'approved', 'Implement plan');
    const items = prompts.callsOf('pick')[0]?.args as { label: string; description: string }[];
    expect(items.map((i) => i.label).sort()).toEqual([plan.id, 'plan-other-abc123'].sort());
    expect(items.map((i) => i.description).sort()).toEqual(['Another plan', plan.title].sort());
    expect(chosen).toBeDefined();
  });

  it('without a status lists the plans that have an implementation record', async () => {
    const { h, env } = await harness();
    const plan = await h.approvedPlan();
    await h.plans.write({ ...plan, id: 'plan-never-run-abc123' });
    await h.impl.implement(plan.id);
    expect((await choosePlan(env, undefined, 'Review'))?.id).toBe(plan.id);
  });
});

describe('Implement Plan (IMP-15)', () => {
  it('shows branch, worktree and limits before it starts, and nothing starts without a yes', async () => {
    const { h, env, prompts } = await harness();
    const plan = await h.approvedPlan();
    prompts.willConfirm(false);

    await implementPlan(env, plan);

    const confirm = prompts.callsOf('confirm')[0]?.args as {
      title: string;
      message: string;
      level: string;
    };
    expect(confirm.title).toBe(`Start an agent on plan ${plan.id}?`);
    expect(confirm.level).toBe('cost');
    expect(confirm.message).toBe(
      [
        `Branch: acadus/${plan.id}`,
        `Worktree: ${path.join(h.worktrees, plan.id)}`,
        'Limits: 60 minutes, 10.0 USD (where the engine can enforce it).',
        'The agent works only in the worktree, never pushes or merges, and you review the diff afterwards.',
      ].join('\n'),
    );
    expect(h.agents.submitted).toEqual([]);
    expect(await h.git().branchExists(`acadus/${plan.id}`)).toBe(false);
  });

  it('adds the note about an uncommitted plan file', async () => {
    const { h, env, prompts } = await harness();
    const plan = await h.approvedPlan({ commit: false });
    prompts.willConfirm(false);
    await implementPlan(env, plan);
    expect((prompts.callsOf('confirm')[0]?.args as { message: string }).message).toMatch(
      /\n\nThe plan file is not committed\. Acadus will commit it first so the branch has it\.$/,
    );
  });

  it('runs the agent, reports done with the branch, offers the review and opens the feedback form', async () => {
    const { h, env, prompts } = await harness();
    const plan = await h.approvedPlan();
    prompts.willConfirm(true).willNotify(undefined);

    await implementPlan(env, plan);

    expect(await h.git().branchExists(`acadus/${plan.id}`)).toBe(true);
    const found = (await h.impl.findRecord(plan.id))!;
    expect(found.record.state).toBe('done');
    const note = notice(prompts, 0);
    expect(note).toMatchObject({
      level: 'info',
      actions: [{ id: 'review', label: 'Review the diff' }],
    });
    // The warnings of the service follow the sentence, each on its own line.
    expect(note.message.split('\n')[0]).toBe(
      `${TITLE}Implementation ${found.record.id} is done: all checks passed on branch acadus/${plan.id}.`,
    );
    expect(note.message.split('\n')[1]).toContain('acadus-kb was not given to the agent');
    expect(prompts.progress[0]?.options).toEqual({
      title: `Implementing ${plan.id}`,
      cancellable: true,
    });
    expect(prompts.progress[0]?.reports.map((r) => r.message)).toEqual([
      'Preparing the branch and worktree',
      `The agent is working on ${plan.id}`,
    ]);
    // The summary had an assumption that changed and something hard: the form shows their drafts.
    expect(env.forms).toHaveLength(1);
    expect(env.forms[0]?.plan).toBe(plan.id);
    expect(env.forms[0]?.drafts.map((d) => d.kind)).toEqual([
      'ideation-suggest',
      'ideation-suggest',
    ]);
  });

  it('commits an uncommitted plan file first, so the branch has it', async () => {
    const { h, env, prompts } = await harness();
    const plan = await h.approvedPlan({ commit: false });
    prompts.willConfirm(true);
    await implementPlan(env, plan);
    const onBranch = await h.git().showFile(`acadus/${plan.id}`, planPath(plan.id));
    expect(onBranch).toContain(`id: ${plan.id}`);
  });

  it('clicking Review the diff opens the diff of the branch', async () => {
    const { h, env, prompts } = await harness();
    const plan = await h.approvedPlan();
    prompts.willConfirm(true).willNotify('review');
    await implementPlan(env, plan);
    await waitUntil(() => env.reviews.length > 0);
    expect(env.reviews).toHaveLength(1);
    expect(env.reviews[0]?.title).toBe(`Implementation of ${plan.id}`);
  });

  it('reports a failed run as a warning naming the checks that did not pass, with the warnings below', async () => {
    const { h, env, prompts } = await harness();
    const plan = await h.approvedPlan();
    h.agents.behavior = () => ({ status: 'failed', text: '', error: 'it stopped' });
    prompts.willConfirm(true);

    await implementPlan(env, plan);

    const found = (await h.impl.findRecord(plan.id))!;
    expect(found.record.state).toBe('failed');
    const note = notice(prompts, 0);
    expect(note.level).toBe('warning');
    expect(note.message.startsWith(`${TITLE}Implementation ${found.record.id} failed: `)).toBe(
      true,
    );
    expect(note.message).toContain('smoke-run skipped');
    expect(note.actions).toEqual([{ id: 'review', label: 'Review the diff' }]);
    expect(env.forms).toEqual([]);
  });

  it('says a cancelled run was marked abandoned, without a review action and without the form', async () => {
    const { h, env, prompts } = await harness();
    const plan = await h.approvedPlan();
    h.agents.behavior = () => ({ status: 'cancelled', text: SUMMARY_JSON, error: 'cancelled' });
    prompts.willConfirm(true);

    await implementPlan(env, plan);

    const found = (await h.impl.findRecord(plan.id))!;
    expect(found.record.state).toBe('abandoned');
    const note = notice(prompts, 0);
    expect(note.message.split('\n')[0]).toBe(
      `${TITLE}Implementation ${found.record.id} was cancelled and marked abandoned. The worktree is at ${found.dir}.`,
    );
    expect(note.actions).toBeUndefined();
    expect(env.forms).toEqual([]);
  });

  it('cancelling the progress cancels the job and marks the record abandoned', async () => {
    const { h, env, prompts } = await harness();
    const plan = await h.approvedPlan();
    h.agents.engine.hang();
    prompts.willConfirm(true);

    const running = implementPlan(env, plan);
    for (let i = 0; i < 400 && h.agents.submitted.length === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    prompts.progress[0]?.cancel();
    await running;

    const found = (await h.impl.findRecord(plan.id))!;
    expect(found.record.state).toBe('abandoned');
    expect(messages(prompts)[0]).toContain('was cancelled and marked abandoned');
  });

  it('reports a branch that cannot be prepared as an error', async () => {
    const { h, env, prompts } = await harness();
    const plan = await h.approvedPlan();
    await h.git().run('branch', `acadus/${plan.id}`);
    prompts.willConfirm(true);
    await implementPlan(env, plan);
    expect(notice(prompts)).toMatchObject({ level: 'error' });
    expect(h.agents.submitted).toEqual([]);
  });
});

describe('the outcome text (IMP-15)', () => {
  const base = {
    record: {
      id: 'impl-x-abcdef',
      branch: 'acadus/plan-x',
      state: 'failed',
      checks: [
        { check: 'manifest-valid', status: 'passed', message: null },
        { check: 'smoke-run', status: 'failed', message: 'm'.repeat(200) },
        { check: 'producer-declares-tests', status: 'failed', message: null },
      ],
    },
    worktree: '/w',
    warnings: ['A warning.', 'Another one.'],
  };

  it('cuts a message at 160 characters, joins the checks with semicolons and adds each warning on its own line', () => {
    const text = outcomeText(base as never);
    expect(text).toBe(
      `Implementation impl-x-abcdef failed: smoke-run failed (${'m'.repeat(160)}); producer-declares-tests failed\nA warning.\nAnother one.`,
    );
  });
});

describe('the feedback after an implementation (IMP-17, IMP-18)', () => {
  async function done() {
    const ctx = await harness();
    const plan = await ctx.h.approvedPlan();
    const outcome = await ctx.h.impl.implement(plan.id);
    const drafts = ctx.h.feedback.draft(plan, outcome.summary!);
    return { ...ctx, plan, drafts, record: outcome.record };
  }

  it('files the drafts the person kept, edited, and keeps their ids in the record', async () => {
    const { h, env, prompts, plan, drafts, record } = await done();
    env.keep = (list) => [{ ...list[0]!, statement: 'Edited statement', label: 'Edited title' }];

    await fileFeedback(env, plan, drafts);

    expect(h.kb.proposals).toHaveLength(1);
    expect(h.kb.proposals[0]?.args.join(' ')).toContain('Edited statement');
    expect(messages(prompts)).toEqual([
      `${TITLE}Filed 1 proposal(s) in the knowledge base for a person to accept or drop.`,
    ]);
    const after = (await h.impl.findRecord(plan.id))!.record;
    expect(after.suggestions?.length).toBe(1);
    expect(after.id).toBe(record.id);
  });

  it('files nothing when the form is closed or nothing is kept', async () => {
    const { h, env, prompts, plan, drafts } = await done();
    env.keep = () => undefined;
    await fileFeedback(env, plan, drafts);
    env.keep = () => [];
    await fileFeedback(env, plan, drafts);
    expect(h.kb.proposals).toEqual([]);
    expect(messages(prompts)).toEqual([]);
  });

  it('names the draft the knowledge base refused, as an error', async () => {
    const { h, env, prompts, plan, drafts } = await done();
    env.keep = (list) => [{ ...list[0]!, statement: 'BROKEN statement' }];
    await fileFeedback(env, plan, drafts);
    expect(notice(prompts)).toMatchObject({ level: 'error' });
    expect(notice(prompts).message).toContain('the idea moved to a later version');
    expect(h.kb.proposals).toHaveLength(1);
  });
});

describe('Review Implementation (IMP-19)', () => {
  it('shows one entry per changed file, without the record files, base against branch', async () => {
    const { h, env } = await harness();
    const plan = await h.approvedPlan();
    const outcome = await h.impl.implement(plan.id);

    await reviewImplementation(env, plan.id);

    expect(env.reviews).toHaveLength(1);
    const [request] = env.reviews;
    expect(request?.title).toBe(`Implementation of ${plan.id}`);
    expect(request?.summary).toContain(
      `Base ${outcome.record.base_commit.slice(0, 8)} on the left`,
    );
    expect(request?.files.map((f) => f.path).sort()).toEqual([
      '.acadus/manifest.yaml',
      'scripts/probe.py',
    ]);
    const probe = request?.files.find((f) => f.path === 'scripts/probe.py');
    expect(probe).toEqual({
      path: 'scripts/probe.py',
      current: null,
      incoming: "print('probe')\n",
    });
    const manifest = request?.files.find((f) => f.path === '.acadus/manifest.yaml');
    expect(manifest?.current).toContain('id: existing');
    expect(manifest?.incoming).toContain('id: probe');
  });

  it('warns when the plan has no implementation record', async () => {
    const { env, prompts } = await harness();
    await reviewImplementation(env, 'plan-none-abc123');
    expect(notice(prompts)).toMatchObject({
      level: 'warning',
      message: `${TITLE}No implementation record for plan plan-none-abc123.`,
    });
    expect(env.reviews).toEqual([]);
  });

  it('warns when the branch has no changes against its base commit', async () => {
    const { h, env, prompts } = await harness();
    const plan = await h.approvedPlan();
    h.agents.behavior = () => ({ status: 'succeeded', text: SUMMARY_JSON });
    await h.impl.implement(plan.id);
    await reviewImplementation(env, plan.id);
    expect(notice(prompts)).toMatchObject({
      level: 'warning',
      message: `${TITLE}The branch has no changes against its base commit.`,
    });
    expect(env.reviews).toEqual([]);
  });

  it('warns when the branch is gone and the record has no head commit', async () => {
    const { h, env, prompts } = await harness();
    const head = (await h.git().head())!;
    const record = {
      format: 'acadus-implementation/1',
      id: 'impl-ghost-abcdef',
      plan: PLAN_ID,
      idea: { idea: IDEA_ID, version: 2, kb: null },
      agent: { job_id: 'j', engine: 'fake', model: null },
      branch: 'acadus/plan-ghost',
      base_commit: head,
      head_commit: null,
      producers: [],
      checks: [],
      state: 'running',
      created_at: '2026-10-31T10:00:00Z',
      ended_at: null,
    };
    await h.writeFile(`.acadus/implementations/${record.id}.json`, encodeRecord(record as never));
    await reviewImplementation(env, PLAN_ID);
    expect(notice(prompts)).toMatchObject({
      level: 'warning',
      message: `${TITLE}The branch acadus/plan-ghost is gone.`,
    });
  });

  it('shows a branch that was merged and deleted from the head commit of the record', async () => {
    const { h, env } = await harness();
    const plan = await h.approvedPlan();
    const o = await h.impl.implement(plan.id);
    await merge(h, plan.id);
    await h.git(o.worktree).run('checkout', '-q', '--detach');
    await h.git().run('worktree', 'remove', '--force', o.worktree);
    await h.git().run('branch', '-D', `acadus/${plan.id}`);
    await reviewImplementation(env, plan.id);
    expect(env.reviews[0]?.files.map((f) => f.path)).toContain('scripts/probe.py');
  });
});

describe('Mark Plan Implemented (IMP-20)', () => {
  it('marks a merged plan without a question', async () => {
    const { h, env, prompts } = await harness();
    const plan = await h.approvedPlan();
    await h.impl.implement(plan.id);
    await merge(h, plan.id);

    expect(await markImplemented(env, plan.id)).toBe(true);

    expect(prompts.callsOf('confirm')).toEqual([]);
    expect((await h.plans.load(plan.id)).status).toBe('implemented');
    expect(messages(prompts)).toEqual([`${TITLE}Plan ${plan.id} is marked implemented.`]);
  });

  it('asks first when the branch is not merged, and marks the plan only after a yes', async () => {
    const { h, env, prompts } = await harness();
    const plan = await h.approvedPlan();
    await h.impl.implement(plan.id);
    prompts.willConfirm(false).willConfirm(true);

    expect(await markImplemented(env, plan.id)).toBe(false);
    expect((await h.plans.load(plan.id)).status).toBe('approved');
    expect(await markImplemented(env, plan.id)).toBe(true);
    expect((await h.plans.load(plan.id)).status).toBe('implemented');
    const confirm = prompts.callsOf('confirm')[0]?.args as { title: string; message: string };
    expect(confirm).toMatchObject({
      title: 'Mark plan implemented',
      message: `The branch of plan ${plan.id} is not merged into the current branch. Mark the plan implemented anyway?`,
    });
  });

  it('reports a plan that cannot be changed as an error', async () => {
    const { env, prompts } = await harness();
    prompts.willConfirm(true);
    expect(await markImplemented(env, 'plan-gone-abc123')).toBe(false);
    expect(notice(prompts).level).toBe('error');
  });
});

describe('the offer to mark a plan implemented after a merge (IMP-21, XC-52)', () => {
  const offers = (prompts: Harness['platform']['prompts']): NotifyOptions[] =>
    prompts
      .callsOf('notify')
      .map((c) => c.args as NotifyOptions)
      .filter((n) => n.message.includes('is merged.'));

  it('FIXED: a plan that was not merged at the first check is offered once it is merged', async () => {
    const { h, env, prompts } = await harness();
    const plan = await h.approvedPlan();
    await h.impl.implement(plan.id);
    const offer = new MergedOffer(env);

    await offer.check();
    await offer.check();
    expect(offers(prompts)).toEqual([]);

    await merge(h, plan.id);
    await offer.check();
    expect(offers(prompts)).toEqual([
      {
        level: 'info',
        message: `${TITLE}The branch of plan ${plan.id} is merged.`,
        actions: [{ id: 'mark', label: 'Mark plan implemented' }],
      },
    ]);
  });

  it('offers each plan once per session, however often the repository changes', async () => {
    const { h, env, prompts } = await harness();
    const plan = await h.approvedPlan();
    await h.impl.implement(plan.id);
    await merge(h, plan.id);
    const offer = new MergedOffer(env);
    await offer.check();
    await offer.check();
    await offer.check();
    expect(offers(prompts)).toHaveLength(1);
  });

  it('merges the checks of changes that arrive while one runs, and offers once', async () => {
    const { h, env, prompts } = await harness();
    const plan = await h.approvedPlan();
    await h.impl.implement(plan.id);
    await merge(h, plan.id);
    const offer = new MergedOffer(env);
    await Promise.all([offer.check(), offer.check(), offer.check()]);
    expect(offers(prompts)).toHaveLength(1);
  });

  it('marks the plan when the button is clicked, asking nothing since it is merged', async () => {
    const { h, env, prompts } = await harness();
    const plan = await h.approvedPlan();
    await h.impl.implement(plan.id);
    await merge(h, plan.id);
    prompts.willNotify('mark');
    await new MergedOffer(env).check();
    await waitUntil(async () => (await h.plans.load(plan.id)).status === 'implemented');
    expect((await h.plans.load(plan.id)).status).toBe('implemented');
    expect(prompts.callsOf('confirm')).toEqual([]);
  });

  it('does not offer a plan that is a draft, implemented, or has no record', async () => {
    const { h, env, prompts } = await harness();
    const plan = await h.approvedPlan();
    await h.plans.write({ ...plan, id: 'plan-no-record-abc123' });
    await h.impl.implement(plan.id);
    await merge(h, plan.id);
    await h.plans.setStatus(plan.id, 'implemented');
    await new MergedOffer(env).check();
    expect(offers(prompts)).toEqual([]);
  });

  it('counts a plan whose check fails as not merged and tries again at the next change', async () => {
    const { h, env, prompts } = await harness();
    const plan = await h.approvedPlan();
    await h.impl.implement(plan.id);
    await merge(h, plan.id);
    const real = h.impl.isMerged.bind(h.impl);
    let broken = true;
    h.impl.isMerged = async (id) => {
      if (broken) throw new Error('git is busy');
      return real(id);
    };
    const offer = new MergedOffer(env);
    await offer.check();
    expect(offers(prompts)).toEqual([]);
    broken = false;
    await offer.check();
    expect(offers(prompts)).toHaveLength(1);
  });

  it('does nothing in a project without plans', async () => {
    const { env, prompts } = await harness();
    await new MergedOffer(env).check();
    expect(prompts.callsOf('notify')).toEqual([]);
  });
});

describe('the commit range diff of a trajectory row (IDX-31)', () => {
  it('shows the changed files of a range of the repository', async () => {
    const { h } = await harness();
    const plan = await h.approvedPlan();
    const o = await h.impl.implement(plan.id);
    const tip = (await h.git().resolve(`acadus/${plan.id}`))!;
    const { openTrajectoryTarget } = await import('../../../src/kb/trajectory/flows');
    const reviews: ReviewRequest[] = [];
    await openTrajectoryTarget(
      {
        workspace: h.workspace,
        showTrajectory: () => undefined,
        openKnowledgeBase: () => undefined,
        openFile: () => undefined,
        showExperiment: () => true,
        openRunLogs: () => true,
        showReview: (request) => {
          reviews.push(request);
          return Promise.resolve(undefined);
        },
      },
      { type: 'commit-diff', base: o.record.base_commit, head: tip, label: 'x' },
    );
    expect(reviews[0]?.files.map((f) => f.path).sort()).toEqual([
      '.acadus/manifest.yaml',
      'scripts/probe.py',
    ]);
    expect(reviews[0]?.title).toBe(
      `Idea trajectory: ${o.record.base_commit.slice(0, 7)}..${tip.slice(0, 7)}`,
    );
    void GitWork;
  });
});
