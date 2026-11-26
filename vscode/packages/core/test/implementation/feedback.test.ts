import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Plan } from '../../src';
import {
  type ImplementationSummary,
  type ProposalDraft,
  draftProposals,
  decodeRecord,
  ImplementationError,
  recordFile,
} from '../../src/implementation';
import { useTempProjects } from '../../src/testing/vitest';
import { IDEA_ID, PLAN_ID, createHarness } from './harness';
import { SchemaCheck } from './schemaCheck';

const temp = useTempProjects();

function summary(revised = ''): ImplementationSummary {
  return {
    summary: 'Built it',
    deviations: ['Smaller sample'],
    assumptionsChanged: ['Latency matters less'],
    hard: ['The CSV has no header', 'The cluster queue is slow'],
    revisedStatement: revised,
  };
}

const plan: Plan = {
  id: PLAN_ID,
  idea: { idea: IDEA_ID, version: 2, kb: null },
  status: 'approved',
  createdAt: 'x',
  title: 'Trust probe',
  brief: 'b',
  approach: 'a',
  acceptanceCriteria: [],
  smoke: { producer: 'probe', params: {} },
  outOfScope: [],
};

describe('feedback drafts', () => {
  it('come from the summary and nothing is filed', async () => {
    const h = await createHarness(temp);
    const drafts = h.feedback.draft(plan, summary());
    expect(drafts.map((d) => d.kind)).toEqual([
      'ideation-suggest',
      'ideation-suggest',
      'ideation-suggest',
    ]);
    expect(drafts.map((d) => d.type)).toEqual(['assumption', 'question', 'question']);
    expect(drafts[0]?.statement).toBe('Latency matters less');
    expect(drafts[1]?.rationale).toContain(PLAN_ID);
    expect(h.kb.proposals).toEqual([]);
  });

  it('the rationale texts are the Kotlin ones', () => {
    const drafts = draftProposals(plan, summary());
    const ref = `Implementing plan ${PLAN_ID} for ${IDEA_ID}@2`;
    expect(drafts[0]?.rationale).toBe(
      `${ref} showed this assumption differs from what the idea took for granted.`,
    );
    expect(drafts[1]?.rationale).toBe(
      `${ref} found this hard; it may be worth recording as an open question.`,
    );
  });

  it('a revised statement becomes one edit with the changes in its rationale', () => {
    const drafts = draftProposals(plan, summary('A sharper statement.'));
    const edit = drafts[0]!;
    expect(edit.kind).toBe('ideation-edit');
    expect(edit.statement).toBe('A sharper statement.');
    expect(edit.ideaId).toBe(IDEA_ID);
    expect(edit.rationale).toBe(
      `Implementing plan ${PLAN_ID} for ${IDEA_ID}@2 changed what we know. Assumption changed: Latency matters less Deviation from the plan: Smaller sample`,
    );
    expect(drafts.map((d) => d.kind)).toEqual([
      'ideation-edit',
      'ideation-suggest',
      'ideation-suggest',
    ]);
    expect(drafts.slice(1).map((d) => d.type)).toEqual(['question', 'question']);
  });

  it('a revised statement of only spaces counts as none', () => {
    const drafts = draftProposals(plan, summary('   '));
    expect(drafts[0]?.type).toBe('assumption');
  });

  it('an empty summary drafts nothing', () => {
    expect(
      draftProposals(plan, {
        summary: 'Done',
        deviations: [],
        assumptionsChanged: [],
        hard: [],
        revisedStatement: '',
      }),
    ).toEqual([]);
  });

  it('a title is the first line cut to 80 characters with three dots', () => {
    const long = 'x'.repeat(200);
    const [draft] = draftProposals(plan, {
      ...summary(),
      assumptionsChanged: [`${long}\nsecond line`],
      hard: [],
    });
    expect(draft?.label).toBe(`${'x'.repeat(79)}...`);
    expect(draft?.label).toHaveLength(82);
    expect(draft?.statement).toBe(`${long}\nsecond line`);
    const [short] = draftProposals(plan, {
      ...summary(),
      assumptionsChanged: ['  short one  \nmore'],
      hard: [],
    });
    expect(short?.label).toBe('short one');
    const [exact] = draftProposals(plan, {
      ...summary(),
      assumptionsChanged: ['y'.repeat(80)],
      hard: [],
    });
    expect(exact?.label).toBe('y'.repeat(80));
    const [trailing] = draftProposals(plan, {
      ...summary(),
      assumptionsChanged: [`${'z'.repeat(78)} ${'w'.repeat(10)}`],
      hard: [],
    });
    expect(trailing?.label).toBe(`${'z'.repeat(78)}...`);
  });

  it('running the implementation never files', async () => {
    const h = await createHarness(temp);
    await h.impl.implement((await h.approvedPlan()).id);
    expect(h.kb.proposals).toEqual([]);
  });
});

describe('filing feedback', () => {
  it('uses the knowledge base commands and returns the ids', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    await h.impl.implement(plan.id);
    const drafts = h.feedback
      .draft(plan, summary('A sharper statement.'))
      .map((d) => ({ ...d, label: `${d.label} edited` }));

    const filed = await h.feedback.file(drafts);

    expect(filed).toHaveLength(drafts.length);
    expect(h.kb.proposals.map((c) => c.command)).toEqual(['propose-edit', 'suggest', 'suggest']);
    // Every value is a --flag=value, and the idea id is the edit's positional argument.
    const [edit, first] = h.kb.proposals;
    expect(edit?.args[0]).toBe(IDEA_ID);
    expect(edit?.args).toContain('--statement=A sharper statement.');
    expect(edit?.args.slice(1).every((a) => a.startsWith('--') && a.includes('='))).toBe(true);
    expect(first?.args.some((a) => a.startsWith('--title=') && a.endsWith('edited'))).toBe(true);
    expect(first?.args.every((a) => a.startsWith('--') && a.includes('='))).toBe(true);
    expect(first?.args.find((a) => a.startsWith('--type='))).toBe('--type=question');
  });

  it('records the ids on the branch through the ops and keeps the earlier fields', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    const outcome = await h.impl.implement(plan.id);
    const drafts = h.feedback.draft(plan, summary('A sharper statement.'));
    const ids = await h.ops.feedbackFile(plan.id, drafts);
    expect(ids).toHaveLength(drafts.length);
    const file = recordFile(outcome.worktree, outcome.record.id);
    const record = decodeRecord(JSON.parse(await readFile(file, 'utf8')));
    expect(record?.suggestions).toEqual(ids);
    expect(
      SchemaCheck.implementationRecord().validate(JSON.parse(await readFile(file, 'utf8'))),
    ).toEqual([]);
    const committed = await h
      .git()
      .showFile(`acadus/${plan.id}`, `.acadus/implementations/${outcome.record.id}.json`);
    expect(committed).toContain(ids[0]);
    expect(record).toEqual({ ...outcome.record, suggestions: ids });
  });

  it('a duplicate the knowledge base dropped has no id and is not recorded', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    await h.impl.implement(plan.id);
    const drafts = h.feedback.draft(plan, summary());
    const filed = await h.feedback.file([
      { ...drafts[0]!, statement: 'DUP statement' },
      drafts[1]!,
    ]);
    expect(filed).toHaveLength(1);
    const ids = await h.ops.feedbackFile(plan.id, [{ ...drafts[0]!, statement: 'DUP statement' }]);
    expect(ids).toEqual([]);
    expect((await h.impl.findRecord(plan.id))?.record.suggestions).toEqual([]);
  });

  it("when acadus-kb does not know who is acting the project's git email is passed", async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    const draft = { ...h.feedback.draft(plan, summary())[0]!, statement: 'NOUSER statement' };
    const filed = await h.feedback.file([draft]);
    expect(filed).toHaveLength(1);
    expect(h.kb.proposals).toHaveLength(2);
    expect(h.kb.proposals[0]?.args.some((a) => a.startsWith('--user'))).toBe(false);
    expect(h.kb.proposals[1]?.args).toContain('--user=test@example.org');
  });

  it('with no git email the refusal stands and the command is not repeated', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    await h.platform.process.run({ argv: ['git', 'config', '--unset', 'user.email'], cwd: h.base });
    // A user.email in the machine's global config would answer the question; only check the repetition then.
    const global = await h.platform.process.run({
      argv: ['git', 'config', 'user.email'],
      cwd: h.base,
    });
    const draft = { ...h.feedback.draft(plan, summary())[0]!, statement: 'NOUSER statement' };
    if (global.exitCode === 0 && global.stdout.trim().length > 0) return;
    await expect(h.feedback.file([draft])).rejects.toThrow(/who is acting/);
    expect(h.kb.proposals).toHaveLength(1);
  });

  it('a failing filing names the proposal and stops, leaving earlier ones filed', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    const drafts = h.feedback.draft(plan, summary());
    const broken = { ...drafts[1]!, label: 'BROKEN one' };
    let error: unknown;
    try {
      await h.feedback.file([drafts[0]!, broken, drafts[2]!]);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ImplementationError);
    expect((error as Error).message).toBe(
      "Filing the proposal 'BROKEN one' failed: the idea moved to a later version",
    );
    expect(h.kb.proposals).toHaveLength(2);
  });

  it('names a failing edit by its idea id', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    const edit = { ...h.feedback.draft(plan, summary('BROKEN statement'))[0]! };
    await expect(h.feedback.file([edit])).rejects.toThrow(
      `Filing the proposal '${IDEA_ID}' failed:`,
    );
  });

  it('a draft with a blank type is filed as a question', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    const draft: ProposalDraft = { ...h.feedback.draft(plan, summary())[0]!, type: '  ' };
    await h.feedback.file([draft]);
    expect(h.kb.proposals[0]?.args).toContain('--type=question');
  });

  it('values that start with a dash cannot be read as flags', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    const draft: ProposalDraft = {
      ...h.feedback.draft(plan, summary())[0]!,
      statement: '--delete-everything',
      label: '-x',
    };
    await h.feedback.file([draft]);
    expect(h.kb.proposals[0]?.args.every((a) => a.startsWith('--') && a.includes('='))).toBe(true);
    expect(h.kb.proposals[0]?.args).toContain('--statement=--delete-everything');
    expect(h.kb.proposals[0]?.args).toContain('--title=-x');
  });

  it('filing nothing asks the knowledge base nothing', async () => {
    const h = await createHarness(temp);
    expect(await h.feedback.file([])).toEqual([]);
    expect(h.kb.calls).toEqual([]);
  });

  it('files nothing when the knowledge base cannot do ideation', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    h.kb.problem = 'No ideation here.';
    await expect(h.feedback.file(h.feedback.draft(plan, summary()))).rejects.toThrow(
      'No ideation here.',
    );
    expect(h.kb.proposals).toEqual([]);
  });

  it('keeps the record untouched when nothing was filed', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan();
    const outcome = await h.impl.implement(plan.id);
    await h.ops.feedbackFile(plan.id, []);
    const text = await readFile(
      path.join(outcome.worktree, '.acadus', 'implementations', `${outcome.record.id}.json`),
      'utf8',
    );
    expect(JSON.parse(text)).toMatchObject({ suggestions: [] });
  });
});
