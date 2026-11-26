/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment */
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ResultKnowledgeBaseKey } from '../../src/exp';
import * as fixtures from '../exp/support/ExperimentFixtures';
import { FakeResultKb } from '../exp/support/FakeResultKb';
import { createExpStack } from './expStack';
import { expectResultShape } from './resultShape';

type Stack = Awaited<ReturnType<typeof createExpStack>>;
let t: Stack;
let kb: FakeResultKb;
const ideaAt = `${fixtures.IDEA}@2`;

beforeEach(async () => {
  kb = new FakeResultKb();
  t = await createExpStack({
    registrations: [(registry) => registry.register(ResultKnowledgeBaseKey, () => kb)],
  });
  await t.h.fake.experiment('sweep', fixtures.complete());
  await t.h.fake.experiment('live', fixtures.running());
  await t.h.fake.experiment('broken', fixtures.invalid());
});
afterEach(async () => {
  await t.h.dispose();
});

const runner = (kind: 'acadus-exp' | 'built-in') =>
  t.h.platform.settings.update('acadus.runner.kind', kind, 'workspace');
type Json = Record<string, any>;

describe('ExperimentToolsTest: the experiment tools over the fake acadus-exp', () => {
  it('testListShowsStateCountsIdeaAndTheProblemsOfAnInvalidFile', async () => {
    const out = await t.call('acadus_experiments');
    expect(out.isError, out.text).toBe(false);
    expectResultShape('acadus_experiments', out.json);
    const list = new Map(((out.json as Json).experiments as Json[]).map((e) => [e.id, e]));
    expect([...list.keys()].sort()).toEqual(['broken', 'live', 'sweep']);
    const sweep = list.get('sweep')!;
    expect(sweep.state).toBe('complete');
    expect(sweep.finished).toBe(4);
    expect(sweep.tests).toEqual([ideaAt]);
    expect(list.get('live')!.state).toBe('running');
    expect(list.get('broken')!.valid).toBe(false);
    expect(list.get('broken')!.problems[0]).toContain('is not a valid int');
  });

  it('testStatusCarriesTheRunsAndTheSlurmFields', async () => {
    await t.h.fake.experiment('cluster', fixtures.slurm());
    const out = await t.call('acadus_experiment_status', { experimentId: 'cluster' });
    expectResultShape('acadus_experiment_status', out.json);
    const s = out.json as Json;
    expect(s.state).toBe('running');
    expect(s.driverAlive).toBe(true);
    expect(s.queued).toBe(1);
    const queued = (s.runs as Json[]).find((r) => r.state === 'queued')!;
    expect(queued.schedulerState).toBe('PENDING');
    expect(queued.schedulerDetail).toBe('Priority');
    expect(queued.jobId).toBe('4711_1');
  });

  it('testCompareHasStatsAndNullStdForOneRun', async () => {
    const out = await t.call('acadus_experiment_compare', { experimentId: 'sweep' });
    expectResultShape('acadus_experiment_compare', out.json);
    const c = out.json as Json;
    expect(c.hasValues).toBe(true);
    const one = c.configurations[1];
    expect(one.failed).toBe(1);
    expect(one.metrics[0].std).toBeNull();
    expect(c.configurations[0].metrics[0].mean).toBe(0.615);
    expect(c.configurations[0].params).toBe('depth=2, lr=0.1');
  });

  it('testCompareWithNothingFinishedHasNoValues', async () => {
    await t.h.fake.experiment(
      'empty',
      `{"producer": "train", "statuses": [], "compare": ${JSON.stringify(fixtures.compareNothingFinished)}}`,
    );
    const c = (await t.call('acadus_experiment_compare', { experimentId: 'empty' })).json as Json;
    expect(c.hasValues).toBe(false);
  });

  it('testAnUnknownOrInvalidExperimentIsAToolErrorWithTheReason', async () => {
    t.state.brave = true;
    expect((await t.call('acadus_experiment_status', { experimentId: 'nope' })).text).toContain(
      "no experiment 'nope'",
    );
    expect((await t.call('acadus_run_experiment', { experimentId: 'broken' })).text).toContain(
      'is not a valid int',
    );
    expect((await t.call('acadus_experiment_status', { experimentId: '  ' })).text).toContain(
      'Pass the experiment id',
    );
  });

  it('testTheRunConfirmationShowsThePlanAndRunStartsTheDriver', async () => {
    await t.h.fake.experiment(
      'sweep',
      `{"producer": "train", "statuses": [${JSON.stringify(fixtures.completeStatus)}], "dry_run": {"configurations": [{"index": 0}], "runs": [{"action": "run"}], "to_run": 1, "skipped": 0, "deferred": 0}}`,
    );
    t.h.platform.prompts.willConfirm(true);
    const out = await t.call('acadus_run_experiment', {
      experimentId: 'sweep',
      target: 'box',
      rerun: true,
    });
    expect(out.isError, out.text).toBe(false);
    expectResultShape('acadus_run_experiment', out.json);
    const asked = t.h.platform.prompts.calls[0]?.args as { title: string; message: string };
    expect(asked.title).toBe("Acadus: run experiment 'sweep'");
    expect(asked.message).toContain("start experiment 'sweep' on target 'box'");
    expect(asked.message).toContain('every run again');
    expect(asked.message).toContain('1 runs in 1 configurations');
    expect((out.json as Json).message).toMatch(/^Started the driver in the background/);
    const call = (await t.h.fake.callsTo('experiment'))
      .filter((c) => c.includes('--detach'))
      .at(-1)!;
    expect(call).toContain('--target');
    expect(call).toContain('box');
    expect(t.h.platform.prompts.progress.map((p) => p.options.title)).toContain(
      'Acadus: starting experiment sweep',
    );
  });

  it('Deny stops acadus_run_experiment before the driver starts', async () => {
    t.h.platform.prompts.willConfirm(false);
    const out = await t.call('acadus_run_experiment', { experimentId: 'sweep' });
    expect(out).toMatchObject({
      isError: true,
      text: "The user declined: run experiment 'sweep'.",
    });
    expect(
      (await t.h.fake.callsTo('experiment')).filter((c) => c.includes('--detach')),
    ).toHaveLength(0);
  });

  it('testCancelReportsTheStoppedState', async () => {
    const out = await t.call('acadus_cancel_experiment', { experimentId: 'live' });
    expectResultShape('acadus_cancel_experiment', out.json);
    const s = out.json as Json;
    expect(s.stopped).toBe('cancelled');
    expect(s.state).toBe('incomplete');
    expect(s.message).toBe('Cancelled.');
    expect(t.h.platform.prompts.calls).toHaveLength(0);
  });

  it('testTheToolsNeedAnAcadusProjectAndTheAcadusExpRunner', async () => {
    await runner('built-in');
    expect((await t.call('acadus_experiments')).text).toContain('acadus-exp runner');
    await runner('acadus-exp');
    await t.h.workspace.platform.fs.remove(path.join(t.h.project.dir, '.acadus'), {
      recursive: true,
    });
    expect((await t.call('acadus_experiments')).text).toContain('not an Acadus project');
  });

  it('testAMissingAcadusExpIsAToolErrorThatSaysHowToInstallIt', async () => {
    await t.h.platform.settings.update(
      'acadus.runner.acadusExpExecutable',
      path.join(t.h.fake.dir, 'gone'),
      'workspace',
    );
    expect((await t.call('acadus_experiments')).text).toContain('acadus-exp is not installed');
  });

  it('testRecordingAnExperimentResultNeedsTheKnowledgeBaseAndThenRecordsIt', async () => {
    // A project with no knowledge base folder: refused before anything is exported.
    const empty = new FakeResultKb({ present: false });
    kb.requirePresent = () => empty.requirePresent();
    t.h.platform.prompts.willConfirm(true);
    const refused = await t.call('acadus_record_experiment_result', {
      experimentId: 'sweep',
      outcome: 'supports',
      statement: 'S',
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('no knowledge base');
    expect((await t.h.fake.callsTo('experiment')).filter((c) => c.includes('export'))).toHaveLength(
      0,
    );

    kb.requirePresent = FakeResultKb.prototype.requirePresent.bind(kb);
    t.h.platform.prompts.willConfirm(true).lenient();
    const out = await t.call('acadus_record_experiment_result', {
      experimentId: 'sweep',
      outcome: 'supports',
      statement: 'Depth 4 wins.',
    });
    expect(out.isError, out.text).toBe(false);
    expectResultShape('acadus_record_experiment_result', out.json);
    const asked = t.h.platform.prompts.calls.find(
      (c) => c.method === 'confirm' && c.answer === true,
    )?.args as { title: string; message: string };
    expect(asked.title).toBe('Acadus: record an experiment result in the knowledge base');
    expect(asked.message).toContain('4 finished runs');
    expect(asked.message).toContain(ideaAt);
    const info = out.json as Json;
    expect(info.success).toBe(true);
    expect(info.resultId).toBe('result-fake-nk2cvj');
    expect(info.next).toContain('acadus_discuss_result');
    expect(info.next).toContain('result-fake-nk2cvj');
    expect(info.runs).toBe(2);
    expect(kb.runCounts).toEqual([2]);
  });

  it('refuses a bad outcome and an empty statement with the recorder messages', async () => {
    t.state.brave = true;
    const outcome = await t.call('acadus_record_experiment_result', {
      experimentId: 'sweep',
      outcome: 'maybe',
      statement: 'S',
    });
    expect(outcome.text).toContain("Unknown outcome 'maybe'. Use one of:");
    const statement = await t.call('acadus_record_experiment_result', {
      experimentId: 'sweep',
      outcome: 'supports',
      statement: '  ',
    });
    expect(statement.text).toContain('Pass the statement');
  });

  it('Deny stops acadus_record_experiment_result before the export', async () => {
    t.h.platform.prompts.willConfirm(false);
    const out = await t.call('acadus_record_experiment_result', {
      experimentId: 'sweep',
      outcome: 'supports',
      statement: 'S',
    });
    expect(out.text).toBe('The user declined: record an experiment result in the knowledge base.');
    expect((await t.h.fake.callsTo('experiment')).filter((c) => c.includes('export'))).toHaveLength(
      0,
    );
  });

  it('a connection without ideation reports supported false with its reason', async () => {
    t.state.brave = true;
    const none = new FakeResultKb({
      problem: 'This knowledge base connection cannot record results.',
    });
    kb.recordResultProblem = () => none.recordResultProblem();
    const out = await t.call('acadus_record_experiment_result', {
      experimentId: 'sweep',
      outcome: 'supports',
      statement: 'S',
    });
    expectResultShape('acadus_record_experiment_result', out.json);
    expect(out.json).toMatchObject({ success: false, supported: false });
  });
});
