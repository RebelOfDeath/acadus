import { describe, expect, it } from 'vitest';
import { encodeRecord, renderPlan, type ImplementationRecord, type Plan } from '@acadus/core';
import {
  isBannerFile,
  lensesForFile,
  planLenses,
  recordLenses,
} from '../../../src/implementation/lensModel';

const plan = (status: Plan['status']): Plan => ({
  id: 'plan-trust-probe-m4n8r1',
  idea: { idea: 'idea-trust-probe-l5hip2', version: 2, kb: null },
  status,
  createdAt: '2026-10-31T09:00:00Z',
  approvedAt: status === 'draft' ? null : '2026-10-31T09:05:00Z',
  approvedBy: status === 'draft' ? null : 'tester',
  title: 'Trust probe',
  brief: 'Build the probe.',
  approach: 'Add a script.',
  acceptanceCriteria: ['It runs.'],
  smoke: { producer: 'probe', target: null, params: {} },
  outOfScope: ['The manuscript'],
});

const titles = (specs: ReturnType<typeof planLenses>) => specs?.map((s) => s.title);

describe('the banner of a plan file (IMP-22, XC-25)', () => {
  it('shows the sentence, Approve plan and Idea trajectory for a draft', () => {
    const specs = planLenses('plan-trust-probe-m4n8r1', renderPlan(plan('draft')), '/p');
    expect(titles(specs)).toEqual([
      'Draft plan for idea-trust-probe-l5hip2@2. Edit it, then approve it.',
      'Approve plan',
      'Idea trajectory',
    ]);
    // The sentence is not a link.
    expect(specs?.[0]?.command).toBeUndefined();
    expect(specs?.[1]).toMatchObject({
      command: 'acadus.implementation.approvePlan',
      args: [{ workspace: '/p', planId: 'plan-trust-probe-m4n8r1' }],
    });
    expect(specs?.[2]).toMatchObject({
      command: 'acadus.trajectory.show',
      args: [{ workspace: '/p', ideaId: 'idea-trust-probe-l5hip2' }],
    });
  });

  it('shows the four actions for an approved plan, in order', () => {
    const specs = planLenses('plan-trust-probe-m4n8r1', renderPlan(plan('approved')), '/p');
    expect(titles(specs)).toEqual([
      'Approved plan for idea-trust-probe-l5hip2@2.',
      'Implement plan',
      'Review the diff',
      'Mark plan implemented',
      'Idea trajectory',
    ]);
    expect(specs?.slice(1, 4).map((s) => s.command)).toEqual([
      'acadus.implementation.implementPlan',
      'acadus.implementation.review',
      'acadus.implementation.markImplemented',
    ]);
  });

  it('shows the status and only the trajectory for the other statuses', () => {
    for (const status of ['implemented', 'abandoned'] as const) {
      expect(titles(planLenses('plan-trust-probe-m4n8r1', renderPlan(plan(status)), '/p'))).toEqual(
        [`Plan for idea-trust-probe-l5hip2@2 (${status}).`, 'Idea trajectory'],
      );
    }
  });

  it('follows an edit of the status in the text, which is why the lenses read the editor', () => {
    const edited = renderPlan(plan('draft')).replace('status: draft', 'status: approved');
    expect(titles(planLenses('plan-trust-probe-m4n8r1', edited, '/p'))?.[1]).toBe('Implement plan');
  });

  it('shows no banner for a file that does not parse as a plan', () => {
    expect(planLenses('plan-x-abc123', '', '/p')).toBeUndefined();
    expect(planLenses('plan-x-abc123', 'just some notes\n', '/p')).toBeUndefined();
    expect(planLenses('plan-x-abc123', '---\nstatus: nonsense\n---\n', '/p')).toBeUndefined();
  });
});

const record: ImplementationRecord = {
  format: 'acadus-implementation/1',
  id: 'impl-trust-probe-d5h27h',
  plan: 'plan-trust-probe-m4n8r1',
  idea: { idea: 'idea-trust-probe-l5hip2', version: 2, kb: null },
  agent: { job_id: 'j', engine: 'fake', model: null },
  branch: 'acadus/plan-trust-probe-m4n8r1',
  base_commit: 'a'.repeat(40),
  head_commit: null,
  producers: [],
  checks: [],
  state: 'running',
  created_at: '2026-10-31T10:00:00Z',
  ended_at: null,
};

describe('the banner of an implementation record (IMP-23, XC-25)', () => {
  it('shows the plan, the idea version and the state, and a link to the trajectory', () => {
    const specs = recordLenses(encodeRecord(record), '/p');
    expect(specs?.map((s) => s.title)).toEqual([
      'Implementation of plan plan-trust-probe-m4n8r1 for idea-trust-probe-l5hip2@2 (running).',
      'Idea trajectory',
    ]);
    expect(specs?.[1]).toMatchObject({
      command: 'acadus.trajectory.show',
      args: [{ workspace: '/p', ideaId: 'idea-trust-probe-l5hip2' }],
    });
  });

  it('shows no banner for text that is not a record', () => {
    expect(recordLenses('', '/p')).toBeUndefined();
    expect(recordLenses('{not json', '/p')).toBeUndefined();
    expect(recordLenses('{"format":"other"}', '/p')).toBeUndefined();
  });
});

describe('which files get a banner', () => {
  it('are the plans directly in the plans folder and the records directly in the implementations folder', () => {
    expect(isBannerFile('.acadus/plans/plan-a.md')).toBe(true);
    expect(isBannerFile('.acadus/implementations/impl-a.json')).toBe(true);
    expect(isBannerFile('.acadus/plans/old/plan-a.md')).toBe(false);
    expect(isBannerFile('.acadus/plans/plan-a.txt')).toBe(false);
    expect(isBannerFile('.acadus/implementations/impl-a.md')).toBe(false);
    expect(isBannerFile('.acadus/manifest.yaml')).toBe(false);
    expect(lensesForFile('paper/main.tex', 'x', '/p')).toBeUndefined();
  });

  it('routes a path to the plan or the record reading', () => {
    expect(
      lensesForFile(
        '.acadus/plans/plan-trust-probe-m4n8r1.md',
        renderPlan(plan('draft')),
        '/p',
      )?.[0]?.title,
    ).toContain('Draft plan');
    expect(
      lensesForFile('.acadus/implementations/x.json', encodeRecord(record), '/p')?.[0]?.title,
    ).toContain('Implementation of plan');
  });
});
