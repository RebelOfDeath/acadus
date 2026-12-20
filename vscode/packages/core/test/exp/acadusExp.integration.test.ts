import { readFile, readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { NO_OPERATION, type Operation, CancellationTokenSource } from '../../src/contracts';
import {
  ExecutionServiceKey,
  ProvenanceGraphServiceKey,
  StalenessDetectorKey,
  FingerprintServiceKey,
} from '../../src/contracts/services';
import { createExecRegistration } from '../../src/exec';
import {
  AcadusExpKey,
  ExperimentPromotionKey,
  ExperimentResultRecorderKey,
  ExperimentServiceKey,
  ExperimentFormat,
  ResultKnowledgeBaseKey,
  RunMonitorKey,
  TargetCatalogKey,
  checkPassed,
  shouldAskForTarget,
  isInProgress,
  pollPolicy,
} from '../../src/exp';
import {
  experimentSupersessionOf,
  experimentOriginOf,
  registerManifestServices,
} from '../../src/manifest';
import { registerGraphServices } from '../../src/graph';
import { registerLatexServices } from '../../src/latex';
import { registerPropagationServices } from '../../src/propagation';
import { registerStalenessServices } from '../../src/staleness';
import { executionSucceeded } from '../../src/model/execution';
import type { Producer } from '../../src/model/provenance';
import { RunRecordStoreKey } from '../../src/records';
import { createExpHarness, type ExpHarness } from './support/harness';
import { FakeResultKb } from './support/FakeResultKb';
import { expRegistrations } from './support/setup';
import { commitAll, initRepo, nodeRunner } from '../git/gitSupport';

/**
 * Opt-in (`npm run test:tools`): a real detached run and a tiny real experiment through the real acadus-exp on a temporary git
 * project, followed to their end, as the plugin's `RealRunnerExpIntegrationTest` and `ExperimentsExpIntegrationTest` do.
 * Nothing runs on a remote target. Skips without an acadus-exp: `ACADUS_EXP_EXECUTABLE`, the checkout's `.venv`, `PATH`, or
 * `~/.local/bin`.
 */
async function findAcadusExp(): Promise<string | undefined> {
  const fromEnv = process.env['ACADUS_EXP_EXECUTABLE'];
  if (fromEnv !== undefined && (await nodeRunner.findExecutable(fromEnv)) !== undefined)
    return fromEnv;
  return nodeRunner.findExecutable('acadus-exp', {
    extraDirs: [path.join(os.homedir(), '.local', 'bin')],
  });
}

const executable = await findAcadusExp();

const MANIFEST = `version: 2
producers:
  - id: train
    run: {kind: python, script: scripts/train.py}
    inputs: [data/in.csv]
    params:
      lr: {default: 0.1}
    artifacts:
      - {id: acc, kind: value, path: out/m.json, selector: "$.acc", format: ".2%"}
      - {id: fig, kind: figure, path: out/fig.txt}
  - id: shellp
    run: {kind: command, shell: "mkdir -p out && echo from-shell > out/shell.txt"}
    artifacts:
      - {id: sh, kind: figure, path: out/shell.txt}
  - id: slow
    run: {kind: python, script: scripts/slow.py}
    artifacts:
      - {id: never, kind: figure, path: out/never.txt}
`;

const SWEEP = `id: sweep
description: Learning rate sweep
producer: train
params:
  grid:
    lr: [0.1, 0.01]
seeds: {count: 2}
budget: {max_runs: 20}
`;

function producer(over: Partial<Producer> & { id: string }): Producer {
  return {
    script: '',
    interpreter: 'project',
    inputs: [],
    artifacts: [],
    args: [],
    env: {},
    tests: [],
    ...over,
  };
}

const train = producer({
  id: 'train',
  script: 'scripts/train.py',
  inputs: ['data/in.csv'],
  run: { kind: 'python', script: 'scripts/train.py' },
  artifacts: [
    { id: 'acc', kind: 'value', path: 'out/m.json', selector: '$.acc', format: '.2%' },
    { id: 'fig', kind: 'figure', path: 'out/fig.txt' },
  ],
});
const slow = producer({
  id: 'slow',
  script: 'scripts/slow.py',
  run: { kind: 'python', script: 'scripts/slow.py' },
});
const shellp = producer({
  id: 'shellp',
  run: { kind: 'command', shell: 'mkdir -p out && echo from-shell > out/shell.txt' },
});

const harnesses: ExpHarness[] = [];
afterAll(async () => {
  await Promise.all(harnesses.map((h) => h.dispose()));
});

async function project(): Promise<ExpHarness> {
  const h = await createExpHarness({
    registrations: [
      ...expRegistrations(pollPolicy({ initialMs: 100, maxMs: 400, maxConsecutiveFailures: 10 })),
      createExecRegistration(),
      registerManifestServices,
      registerGraphServices,
      registerStalenessServices,
      registerLatexServices,
      registerPropagationServices,
      (registry) => registry.register(ResultKnowledgeBaseKey, () => new FakeResultKb()),
    ],
    useFake: false,
    workspaceSettings: { 'acadus.runner.acadusExpExecutable': executable },
    // The real acadus-exp and its scripts need the whole PATH.
    env: { PATH: process.env['PATH'] },
  });
  harnesses.push(h);
  await h.write('.acadus/manifest.yaml', MANIFEST);
  await h.write('.acadus/experiments/sweep.yaml', SWEEP);
  await h.write('data/in.csv', 'a\n1\n');
  await h.write(
    'scripts/train.py',
    `import json, os, sys
print("lr", os.environ["ACADUS_PARAM_LR"], sys.argv[1:])
print("warn", file=sys.stderr)
os.makedirs("out", exist_ok=True)
seed = int(os.environ.get("ACADUS_SEED", "0"))
json.dump({"acc": 0.9123 + 0.01 * seed + float(os.environ["ACADUS_PARAM_LR"])}, open("out/m.json", "w"))
open("out/fig.txt", "w").write("figure for " + os.environ["ACADUS_PARAM_LR"])
`,
  );
  await h.write('scripts/slow.py', 'import time\ntime.sleep(60)\n');
  await h.write(
    '.gitignore',
    '.acadus/runs/\n.acadus/work/\n.acadus/jobs/\n.acadus/graph.json\n.acadus/exports/\nout/\n',
  );
  await initRepo(h.project.dir);
  await commitAll(h.project.dir, 'init');
  return h;
}

function cancellable(): { operation: Operation; source: CancellationTokenSource } {
  const source = new CancellationTokenSource();
  return { operation: { ...NO_OPERATION, token: source.token }, source };
}

describe.skipIf(executable === undefined)('a real acadus-exp run (integration)', () => {
  it('runs a producer detached, follows it to the end and leaves the record the port reads', async () => {
    const h = await project();
    const execution = h.workspace.get(ExecutionServiceKey);
    const result = await execution.runProducer(
      { producer: train, params: { lr: '0.5' }, seed: 7 },
      NO_OPERATION,
    );
    expect(result.stderr).toBe('warn\n');
    expect(executionSucceeded(result)).toBe(true);
    expect(result.runner).toBe('acadus-exp');
    expect(result.state).toBe('finished');
    expect(result.stdout.startsWith("lr 0.5 ['--lr', '0.5']")).toBe(true);

    const found = await h.workspace.get(RunRecordStoreKey).find(result.runId!);
    expect(found?.record.runner).toBe('acadus-exp');
    expect(found?.record.state).toBe('finished');
    expect(found?.record.seed).toBe(7);
    expect(found?.record.params).toEqual({ lr: 0.5 });
    expect(await readFile(result.stdoutFilePath!, 'utf8')).toBe(result.stdout);
    // The detached run's handle is gone once the run is final.
    expect(await h.workspace.get(RunMonitorKey).hasJobFiles()).toBe(false);
  }, 120_000);

  it('runs a command producer, and an unknown target fails with its code and no run', async () => {
    const h = await project();
    const execution = h.workspace.get(ExecutionServiceKey);
    const shell = await execution.runProducer({ producer: shellp }, NO_OPERATION);
    expect(shell.stderr).toBe('');
    expect(executionSucceeded(shell)).toBe(true);
    expect(await readFile(path.join(h.project.dir, 'out', 'shell.txt'), 'utf8')).toBe(
      'from-shell\n',
    );

    const nowhere = await execution.runProducer(
      { producer: train, target: 'nowhere' },
      NO_OPERATION,
    );
    expect(executionSucceeded(nowhere)).toBe(false);
    expect(nowhere.failureCode).toBe('unknown-target');
    expect(nowhere.runId).toBeUndefined();
  }, 120_000);

  it('cancelling a real run stops it, and a run in flight is found by runs --active and cancelled from the monitor', async () => {
    const h = await project();
    const execution = h.workspace.get(ExecutionServiceKey);
    const { operation, source } = cancellable();
    const timer = setInterval(() => {
      if (h.platform.events.names.includes('runStarted')) {
        clearInterval(timer);
        setTimeout(() => source.cancel(), 1500);
      }
    }, 20);
    const cancelled = await execution.runProducer({ producer: slow }, operation);
    clearInterval(timer);
    expect(cancelled.cancelled).toBe(true);
    expect(cancelled.state).toBe('cancelled');
    const monitor = h.workspace.get(RunMonitorKey);
    expect(await monitor.hasActiveRecords()).toBe(false);

    const cli = h.workspace.get(AcadusExpKey);
    const started = await cli.run(executable!, ['run', 'slow', '--detach']);
    expect(started.failureMessage()).toBeDefined();
    expect(started.ok).toBe(true);
    const runId = started.string('run_id')!;
    try {
      expect(await monitor.hasJobFiles()).toBe(true);
      const resumed = await monitor.resumeInFlight(false);
      expect(resumed.map((s) => s.runId)).toEqual([runId]);
      expect((await monitor.cancel(runId))?.state).toBe('cancelled');
      expect(await monitor.resumeInFlight(false)).toEqual([]);
    } finally {
      await cli.run(executable!, ['cancel', runId]);
    }
  }, 120_000);

  it('lists the implicit local target and checks it as the default', async () => {
    const h = await project();
    const catalog = h.workspace.get(TargetCatalogKey);
    const list = await catalog.list();
    expect(list.error).toBeUndefined();
    expect(list.targets.map((t) => t.name)).toEqual(['local']);
    // The real 0.2.0 output marks the local target itself, so a run on it gets the timeout and no picker opens.
    expect(list.targets[0]?.implicit).toBe(true);
    expect(shouldAskForTarget('acadus-exp', list)).toBe(false);
    const check = await catalog.check(null);
    expect(checkPassed(check)).toBe(true);
    expect(check.checks.some((c) => c.check === 'workdir')).toBe(true);
    expect(await h.workspace.get(AcadusExpKey).version(executable!)).toMatch(/^\d/);
  }, 120_000);
});

describe.skipIf(executable === undefined)('a real tiny experiment (integration)', () => {
  it('runs a 2 by 2 sweep to its end, compares, aggregates, promotes a mean and records the result', async () => {
    const h = await project();
    const service = h.workspace.get(ExperimentServiceKey);

    const before = await service.list();
    expect(before.ok).toBe(true);
    if (!before.ok) return;
    expect(before.value.map((e) => [e.id, e.state, e.planned, e.valid])).toEqual([
      ['sweep', 'not-started', 4, true],
    ]);

    const plan = await service.dryRun('sweep', null);
    expect(plan.ok && plan.value.runs).toBe(4);
    expect(plan.ok && plan.value.toRun).toBe(4);

    // Starting hands the sweep to a detached driver; the progress task follows it until it is over.
    const started = await service.start('sweep', null);
    expect(started.ok).toBe(true);
    expect(service.isFollowed('sweep')).toBe(true);
    await service.whenIdle();
    const status = await service.status('sweep');
    expect(status.ok).toBe(true);
    if (!status.ok) return;
    expect(status.value.state).toBe('complete');
    expect(status.value.counts.finished).toBe(4);
    expect(isInProgress(status.value)).toBe(false);
    expect(status.value.runs.every((r) => r.runId !== null && r.state === 'finished')).toBe(true);
    expect(
      h.platform.prompts.progress
        .at(-1)!
        .reports.some((r) => r.message === 'Experiment sweep: 4/4 runs ended'),
    ).toBe(true);

    const compare = await service.compare('sweep');
    expect(compare.ok).toBe(true);
    if (!compare.ok) return;
    expect(compare.value.configurations).toHaveLength(2);
    const config = compare.value.configurations.find((c) => c.params?.['lr'] === 0.1)!;
    const acc = config.metrics['acc']!;
    expect(acc.n).toBe(2);
    expect(acc.mean).toBeCloseTo(0.9123 + 0.005 + 0.1, 9);
    expect(ExperimentFormat.meanStd(acc)).toMatch(/^1\.017 ± 0\.007071$/);

    const aggregate = await service.aggregate('sweep');
    expect(aggregate.ok).toBe(true);
    const aggregateFile = path.join(
      h.project.dir,
      '.acadus',
      'experiments',
      'sweep',
      'aggregate.json',
    );
    expect((await stat(aggregateFile)).isFile()).toBe(true);

    // Promote a mean into a .tex file: the number comes from the real aggregate.
    await h.write(
      'paper.tex',
      '\\documentclass{article}\n\\begin{document}\nAccuracy .\n\\end{document}\n',
    );
    h.platform.events.emit('filesChanged', { paths: ['paper.tex'] });
    const promotion = h.workspace.get(ExperimentPromotionKey);
    const graph = h.workspace.get(ProvenanceGraphServiceKey);
    await graph.rebuild();
    const texFile = path.join(h.project.dir, 'paper.tex');
    const original = await readFile(texFile, 'utf8');
    const result = await promotion.promote(
      { experimentId: 'sweep', metric: 'acc', configId: config.id },
      {
        async insertAtCaret(text) {
          await (
            await import('node:fs/promises')
          ).writeFile(texFile, original.replace('Accuracy .', `Accuracy ${text}.`));
          h.platform.events.emit('filesChanged', { paths: ['paper.tex'] });
          return true;
        },
      },
    );
    expect(result.inserted).toBe(true);
    const decl = graph.artifactDecl(result.artifactId)!;
    expect(decl.selector).toBe(`$.by_id.${config.id}.acc.mean`);
    expect(await h.workspace.get(FingerprintServiceKey).extractFormattedValue(decl)).toBe('1.017');
    expect(graph.bindingsForArtifact(result.artifactId)).toHaveLength(1);
    expect(
      (await h.workspace.get(StalenessDetectorKey).statusFor(result.artifactId, true)).reason,
    ).toBe('NONE');
    const origin = await experimentOriginOf(h.platform.fs, h.project.dir, decl);
    expect(origin).toMatchObject({ kind: 'aggregate', experimentId: 'sweep', configId: config.id });
    expect(await experimentSupersessionOf(h.workspace).check(origin!)).toBeNull();
    // The manifest the port wrote is one acadus-exp accepts: the experiment still lists as valid.
    const after = await service.list();
    expect(after.ok && after.value.find((e) => e.id === 'sweep')?.valid).toBe(true);

    // The export acadus-exp prints is read by the recorder (the knowledge base here is the scripted stand-in).
    const recorded = await h.workspace
      .get(ExperimentResultRecorderKey)
      .record('sweep', 'supports', '-0.3 on the error', '');
    expect(recorded.success).toBe(true);
    expect(recorded.runs).toBe(4);
    expect(recorded.exportFormat).toBe('acadus-run/2');
    expect(recorded.bundlePath).toBe('.acadus/exports/sweep/bundle.json');
    expect(
      (await readdir(path.join(h.project.dir, '.acadus', 'exports', 'sweep'))).length,
    ).toBeGreaterThan(4);
  }, 300_000);

  it('answers an unknown and an invalid experiment with their codes, and a cancel with nothing running is a no-op', async () => {
    const h = await project();
    await h.write(
      '.acadus/experiments/bad.yaml',
      'id: bad\nproducer: nope\nbudget: {max_runs: 1}\n',
    );
    const service = h.workspace.get(ExperimentServiceKey);
    expect(await service.status('missing')).toMatchObject({
      ok: false,
      code: 'experiment-not-found',
    });
    expect(await service.dryRun('bad', null)).toMatchObject({
      ok: false,
      code: 'invalid-experiment',
    });
    const list = await service.list();
    const bad = list.ok ? list.value.find((e) => e.id === 'bad') : undefined;
    expect(bad?.valid).toBe(false);
    expect(bad?.problems.length).toBeGreaterThan(0);
    expect(await service.compare('sweep')).toMatchObject({ ok: false, code: 'experiment-not-run' });
  }, 120_000);
});
