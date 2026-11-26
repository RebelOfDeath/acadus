/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment */
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProvenanceGraphServiceKey } from '../../src';
import { THREE_TARGETS } from '../exp/support/FakeAcadusExp';
import { createExpStack } from './expStack';
import { expectResultShape } from './resultShape';

type Stack = Awaited<ReturnType<typeof createExpStack>>;
let t: Stack;

const MANIFEST = `version: 2
producers:
  - id: train
    run: {kind: python, script: scripts/train.py}
    params: {lr: {default: 0.1}}
    target: laptop
    artifacts:
      - {id: fig, kind: figure, path: out/fig.png}
  - id: prep
    run: {kind: command, argv: [make, data]}
    artifacts:
      - {id: d, kind: figure, path: out/d.png}
`;

beforeEach(async () => {
  t = await createExpStack();
  await t.writeProject({
    '.acadus/manifest.yaml': MANIFEST,
    'scripts/train.py': "print('x')\n",
  });
  await t.h.workspace.get(ProvenanceGraphServiceKey).rebuild();
});
afterEach(async () => {
  await t.h.dispose();
});

const runner = (kind: 'acadus-exp' | 'built-in') =>
  t.h.platform.settings.update('acadus.runner.kind', kind, 'workspace');

describe('RunnerToolsTest: targets and checks follow the runner setting', () => {
  it('testTargetsListsWhatAcadusExpKnows', async () => {
    await t.h.fake.targets(THREE_TARGETS);
    const out = await t.call('acadus_targets');
    expect(out.isError).toBe(false);
    expectResultShape('acadus_targets', out.json);
    const report = out.json as Record<string, any>;
    expect(report.runner).toBe('acadus-exp');
    expect(report.defaultTarget).toBe('laptop');
    expect(report.targets.map((x: { name: string }) => x.name)).toEqual(['laptop', 'box', 'bad']);
    expect(report.targets.map((x: { valid: boolean }) => x.valid)).toEqual([true, true, false]);
    expect(report.targets[1].host).toBe('gpu-box');
    expect(report.targets[1].environment).toBe('docker');
    expect(report.targets[2].problems).toEqual(["unknown host 'weird'"]);
    expect(report.note).toBeNull();
  });

  it('testWithNoTargetsConfiguredTheNoteSaysAcadusExpUsesALocalOne', async () => {
    const report = (await t.call('acadus_targets')).json as Record<string, any>;
    expect(report.targets.map((x: { name: string }) => x.name)).toEqual(['local']);
    expect(report.note).toContain('implicit local');
  });

  it('testTargetsUnderTheBuiltInRunnerExplainsThereAreNone', async () => {
    await runner('built-in');
    const out = await t.call('acadus_targets');
    expectResultShape('acadus_targets', out.json);
    const report = out.json as Record<string, any>;
    expect(report.runner).toBe('built-in');
    expect(report.targets).toEqual([]);
    expect(report.note).toContain('this machine only');
    expect(await t.h.fake.calls()).toHaveLength(0);
  });

  it('testTargetsWhenAcadusExpIsMissingSaysSoInTheNote', async () => {
    await t.h.platform.settings.update(
      'acadus.runner.acadusExpExecutable',
      path.join(t.h.fake.dir, 'gone'),
      'workspace',
    );
    const report = (await t.call('acadus_targets')).json as Record<string, any>;
    expect(report.targets).toEqual([]);
    expect(report.note).toBe('acadus-exp is not installed');
  });

  it('testCheckTargetReturnsEachCheck', async () => {
    await t.h.fake
      .checks(`{"box": {"checks": [{"check": "connection", "status": "ok", "message": "gpu-box answers"},
      {"check": "rsync", "status": "warning", "message": "rsync missing"}], "failed": 0, "warnings": 1}}`);
    t.state.brave = true;
    const out = await t.call('acadus_check_target', { target: 'box' });
    expect(out.isError).toBe(false);
    expectResultShape('acadus_check_target', out.json);
    const report = out.json as Record<string, any>;
    expect(report.ok).toBe(true);
    expect(report.target).toBe('box');
    expect(report.warnings).toBe(1);
    expect(
      report.checks.map((c: { check: string; status: string }) => [c.check, c.status]),
    ).toEqual([
      ['connection', 'ok'],
      ['rsync', 'warning'],
    ]);
  });

  it('testCheckTargetReportsAFailedCheckAsAResultAndAnUnknownTargetAsAnError', async () => {
    await t.h.fake.checks(
      `{"box": {"checks": [{"check": "connection", "status": "failed", "message": "refused"}], "failed": 1, "warnings": 0}}`,
    );
    t.state.brave = true;
    const failed = (await t.call('acadus_check_target', { target: 'box' })).json as Record<
      string,
      any
    >;
    expect(failed.ok).toBe(false);
    expect(failed.failed).toBe(1);

    const unknown = await t.call('acadus_check_target', { target: 'nope' });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain("no target named 'nope'");
  });

  it('testCheckTargetNeedsAcadusExp', async () => {
    t.state.brave = true;
    await runner('built-in');
    expect((await t.call('acadus_check_target', { target: 'box' })).text).toContain(
      'built-in runner',
    );
    await runner('acadus-exp');
    await t.h.platform.settings.update(
      'acadus.runner.acadusExpExecutable',
      path.join(t.h.fake.dir, 'gone'),
      'workspace',
    );
    expect((await t.call('acadus_check_target', { target: 'box' })).text).toContain(
      'acadus-exp was not found',
    );
  });

  it('asks before a check reaches the host, and Deny stops it', async () => {
    t.h.platform.prompts.willConfirm(false);
    const out = await t.call('acadus_check_target', { target: 'box' });
    expect(out).toMatchObject({ isError: true, text: 'The user declined: check target.' });
    const asked = t.h.platform.prompts.calls[0]?.args as { message: string };
    expect(asked.message).toBe(
      "An AI agent wants to run acadus-exp's checks for target 'box', which may connect to its host.",
    );
    expect(await t.h.fake.callsTo('targets')).toHaveLength(0);
  });

  it('names the default target in the question when none is given', async () => {
    t.h.platform.prompts.willConfirm(false);
    await t.call('acadus_check_target', {});
    expect((t.h.platform.prompts.calls[0]?.args as { message: string }).message).toContain(
      "for target 'default'",
    );
  });

  it('the tools say the project is not an Acadus project without .acadus', async () => {
    await t.h.workspace.platform.fs.remove(path.join(t.h.project.dir, '.acadus'), {
      recursive: true,
    });
    expect((await t.call('acadus_targets')).text).toContain('not an Acadus project yet');
  });
});

describe('RunnerToolsTest: regenerate follows the runner', () => {
  it('testRegenerateWithATargetAndParamsReachesAcadusExp', async () => {
    t.state.brave = true;
    const out = await t.call('acadus_regenerate', {
      producerId: 'train',
      target: 'box',
      params: { lr: '0.5' },
    });
    expect(out.isError, out.text).toBe(false);
    expectResultShape('acadus_regenerate', out.json);
    const run = (out.json as { runs: Record<string, any>[] }).runs[0]!;
    expect(run.succeeded).toBe(true);
    expect(run.runner).toBe('acadus-exp');
    expect(run.runId).toBe('train-fake-001');
    expect(run.state).toBe('finished');
    const args = (await t.h.fake.callsTo('run'))[0]!;
    expect(args[args.indexOf('--target') + 1]).toBe('box');
    expect(args).toContain('lr=0.5');
  });

  it('testRegenerateWithATargetUnderTheBuiltInRunnerIsAnErrorAndRunsNothing', async () => {
    t.state.brave = true;
    await runner('built-in');
    for (const args of [
      { producerId: 'train', target: 'box' },
      { producerId: 'train', params: { lr: '1' } },
    ]) {
      const out = await t.call('acadus_regenerate', args);
      expect(out.isError).toBe(true);
      expect(out.text).toContain('need the acadus-exp runner');
    }
    const all = await t.call('acadus_regenerate_all_stale', { target: 'box' });
    expect(all.text).toContain('need the acadus-exp runner');
    expect(await t.h.fake.calls()).toHaveLength(0);
  });

  it('testRegenerateWhenAcadusExpIsMissingReportsItInTheRunAndSwitchesNothing', async () => {
    t.state.brave = true;
    await t.h.platform.settings.update(
      'acadus.runner.acadusExpExecutable',
      path.join(t.h.fake.dir, 'gone'),
      'workspace',
    );
    const out = await t.call('acadus_regenerate', { producerId: 'train' });
    const run = (out.json as { runs: Record<string, any>[] }).runs[0]!;
    expect(run.succeeded).toBe(false);
    expect(run.failureCode).toBe('acadus-exp-missing');
    expect(run.stderrTail).toContain('acadus-exp');
    expect(t.h.platform.settings.get('acadus.runner.kind')).not.toBe('built-in');
  });

  it('testACommandProducerRunsThroughAcadusExpAndIsRefusedByTheBuiltInRunner', async () => {
    t.state.brave = true;
    const viaExp = (await t.call('acadus_regenerate', { producerId: 'prep' })).json as {
      runs: Record<string, any>[];
    };
    expect(viaExp.runs[0]!.succeeded).toBe(true);

    await runner('built-in');
    const viaBuiltIn = (await t.call('acadus_regenerate', { producerId: 'prep' })).json as {
      runs: Record<string, any>[];
    };
    expect(viaBuiltIn.runs[0]!.succeeded).toBe(false);
    expect(viaBuiltIn.runs[0]!.failureCode).toBe('not-supported');
    expect(viaBuiltIn.runs[0]!.stderrTail).toContain('Python scripts only');
  });

  it('testListProducersShowsTheRunKindTargetAndParams', async () => {
    const out = await t.call('acadus_list_producers');
    expectResultShape('acadus_list_producers', out.json);
    const producers = new Map(
      (out.json as { producers: Record<string, any>[] }).producers.map((p) => [p.id, p]),
    );
    expect(producers.get('train')).toMatchObject({
      runKind: 'python',
      target: 'laptop',
      paramNames: ['lr'],
    });
    expect(producers.get('prep')).toMatchObject({ runKind: 'command', script: 'make data' });
  });
});
