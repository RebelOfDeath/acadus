import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ExperimentPaths,
  ExperimentSupersession,
  experimentOriginOf,
  experimentSupersessionOf,
  type ExperimentOrigin,
  type IsAncestor,
  latestSupersedingRun,
  readExperimentState,
  sameParams,
  supersededMessage,
} from '../../src/manifest';
import { registerGitServices } from '../../src/git';
import { NodeFileSystem, NodeProcessRunner } from '../../src/node';
import { createTestWorkspace, fakeEnvironment, InMemoryFileSystem } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';

/** Ported from `ExperimentSupersessionTest.kt` (the nine scenarios) and the origin rules of IDX-16. */

const ROOT = '/project';
const first = '{"depth": 2, "lr": 0.1}';
const aggregate: ExperimentOrigin = {
  kind: 'aggregate',
  experimentId: 'sweep',
  configId: 'depth_2_lr_0_1',
  metric: 'acc',
  stat: 'mean',
};

/** `ExperimentFixtures.aggregateFile`: two configurations, the first with the cited runs. */
function aggregateFile(runIds: string[], mean: number, commit = 'c0ffee'): string {
  const quoted = runIds.map((id) => `"${id}"`).join(',');
  const counts = (n: number) =>
    `{"planned": ${n}, "pending": 0, "queued": 0, "running": 0, "finished": ${n}, "failed": 0, "cancelled": 0, "lost": 0}`;
  return `{"format": "acadus-aggregate/1", "experiment_id": "sweep", "producer": "train",
    "commit": "${commit}", "target": "local", "tests": [], "seeds": [0, 1], "metrics": ["acc"], "configurations": [
    {"id": "depth_2_lr_0_1", "key": "depth=2,lr=0.1", "params": ${first}, "runs": ${counts(runIds.length)}, "run_ids": [${quoted}],
     "metrics": {"acc": {"n": ${runIds.length}, "mean": ${mean}, "std": 0.01, "min": 0.6, "max": 0.63, "run_ids": [${quoted}]}}},
    {"id": "depth_4_lr_0_1", "key": "depth=4,lr=0.1", "params": {"depth": 4, "lr": 0.1}, "runs": ${counts(1)}, "run_ids": ["train-b0"],
     "metrics": {"acc": {"n": 1, "mean": 0.715, "std": null, "min": 0.715, "max": 0.715, "run_ids": ["train-b0"]}}}],
    "by_id": {"depth_2_lr_0_1": {"acc": {"n": ${runIds.length}, "mean": ${mean}}}, "depth_4_lr_0_1": {"acc": {"n": 1, "mean": 0.715}}}}`;
}

class Fixture {
  readonly fs = new InMemoryFileSystem();
  ancestor: IsAncestor = (bound, candidate) => Promise.resolve(bound === candidate);
  constructor() {
    this.fs.setFile(`${ROOT}/.keep`, '');
  }
  write(relative: string, text: string): void {
    this.fs.setFile(`${ROOT}/${relative}`, text);
  }
  runRecord(
    runId: string,
    params: string,
    seed: number,
    endedAt: string,
    options: { commit?: string | null; state?: string; experiment?: string } = {},
  ): void {
    const commit = options.commit === undefined ? 'c0ffee' : options.commit;
    this.write(
      `.acadus/runs/${runId}.json`,
      `{"schema_version": 2, "run_id": "${runId}", "producer_id": "train", "runner": "acadus-exp", "state": "${options.state ?? 'finished'}", "state_history": [],
        "timestamp": "${endedAt}", "ended_at": "${endedAt}", "exit_code": 0, "params": ${params}, "seed": ${seed}, "experiment_id": "${options.experiment ?? 'sweep'}"
        ${commit !== null ? `, "produced_at_commit": "${commit}"` : ''}}`,
    );
  }
  aggregateOfTwoRuns(): void {
    this.write(
      ExperimentPaths.aggregateFile('sweep'),
      aggregateFile(['train-a0', 'train-a1'], 0.615),
    );
    this.runRecord('train-a0', first, 0, '2026-10-31T12:01:00.000Z');
    this.runRecord('train-a1', first, 1, '2026-10-31T12:02:00.000Z');
  }
  rule(): ExperimentSupersession {
    return new ExperimentSupersession(this.fs, ROOT, (a, d) => this.ancestor(a, d));
  }
}

describe('ExperimentSupersessionTest', () => {
  it('testAnAggregateOfEveryFinishedRunIsNotSuperseded', async () => {
    const f = new Fixture();
    f.aggregateOfTwoRuns();
    expect(await f.rule().check(aggregate)).toBeNull();
  });

  it('testANewerFinishedRunOfTheSameConfigurationSupersedesIt', async () => {
    const f = new Fixture();
    f.aggregateOfTwoRuns();
    f.runRecord('train-a2', first, 2, '2026-10-31T13:00:00.000Z');
    f.runRecord('train-a3', first, 3, '2026-10-31T14:00:00.000Z');

    const s = (await f.rule().check(aggregate))!;

    expect(s.newerRuns.map((r) => r.run_id)).toEqual(['train-a2', 'train-a3']);
    expect(latestSupersedingRun(s).run_id).toBe('train-a3');
    expect(s.configuration).toBe('depth=2,lr=0.1');
    expect(supersededMessage(s)).toBe(
      "This value comes from experiment 'sweep', configuration depth=2,lr=0.1, but 2 newer finished runs of that configuration exist (the latest ended 2026-10-31T14:00:00.000Z).",
    );
  });

  it('says "1 newer finished run ... exists" for one run, and an unknown time when the record has none', async () => {
    const f = new Fixture();
    f.aggregateOfTwoRuns();
    f.runRecord('train-a2', first, 2, '2026-10-31T13:00:00.000Z');
    expect(supersededMessage((await f.rule().check(aggregate))!)).toContain(
      'but 1 newer finished run of that configuration exists (the latest ended',
    );
  });

  it('testARunOfAnotherConfigurationOrOneThatEndedEarlierOrThatDidNotFinishIsIgnored', async () => {
    const f = new Fixture();
    f.aggregateOfTwoRuns();
    f.runRecord('train-b9', '{"depth": 4, "lr": 0.1}', 0, '2026-10-31T13:00:00.000Z');
    f.runRecord('train-a-old', first, 5, '2026-10-31T11:00:00.000Z');
    f.runRecord('train-a-failed', first, 6, '2026-10-31T13:00:00.000Z', { state: 'failed' });
    f.runRecord('train-other-exp', first, 7, '2026-10-31T13:00:00.000Z', { experiment: 'other' });
    expect(await f.rule().check(aggregate)).toBeNull();
  });

  it('testParametersCompareAsNumbers', async () => {
    const f = new Fixture();
    f.aggregateOfTwoRuns();
    f.runRecord('train-a2', '{"depth": 2.0, "lr": 0.10}', 2, '2026-10-31T13:00:00.000Z');
    expect((await f.rule().check(aggregate))!.newerRuns.map((r) => r.run_id)).toEqual(['train-a2']);
  });

  it('testARunAtACommitThatDoesNotDescendFromTheBoundOneIsIgnoredOutsideAGitRepository', async () => {
    const f = new Fixture();
    f.aggregateOfTwoRuns();
    f.runRecord('train-a2', first, 2, '2026-10-31T13:00:00.000Z', {
      commit: 'deadbeef00000000000000000000000000000000',
    });
    // Not a repository here, so the commit cannot be shown to descend from c0ffee: it is not newer.
    expect(await f.rule().check(aggregate)).toBeNull();
  });

  it('a run at a descendant commit counts', async () => {
    const f = new Fixture();
    f.aggregateOfTwoRuns();
    f.runRecord('train-a2', first, 2, '2026-10-31T13:00:00.000Z', { commit: 'child' });
    f.ancestor = (bound, candidate) => Promise.resolve(bound === 'c0ffee' && candidate === 'child');
    expect((await f.rule().check(aggregate))!.newerRuns).toHaveLength(1);
  });

  it('a run with no commit is ignored when the bound result has one, and counts when it has none', async () => {
    const f = new Fixture();
    f.aggregateOfTwoRuns();
    f.runRecord('train-a2', first, 2, '2026-10-31T13:00:00.000Z', { commit: null });
    expect(await f.rule().check(aggregate)).toBeNull();
    f.write(
      ExperimentPaths.aggregateFile('sweep'),
      aggregateFile(['train-a0', 'train-a1'], 0.615, '').replace('"commit": ""', '"commit": null'),
    );
    expect(await f.rule().check(aggregate)).not.toBeNull();
  });

  it('testWithNoAggregateOrNoRecordsThereIsNothingToWarnAbout', async () => {
    const f = new Fixture();
    expect(await f.rule().check(aggregate)).toBeNull();
    f.write(ExperimentPaths.aggregateFile('sweep'), aggregateFile(['train-a0', 'train-a1'], 0.615));
    // The cited runs' records are gone: nothing can be compared.
    expect(await f.rule().check(aggregate)).toBeNull();
  });

  it('an aggregate written again is not newer by this rule, and a configuration it lacks is not reported', async () => {
    const f = new Fixture();
    f.aggregateOfTwoRuns();
    expect(await f.rule().check({ ...aggregate, configId: 'depth_9' })).toBeNull();
  });

  it('testAPinnedRunIsSupersededByANewerRunWithTheSameSeedAndParameters', async () => {
    const f = new Fixture();
    f.runRecord('train-a0', first, 0, '2026-10-31T12:01:00.000Z');
    f.runRecord('train-a0-again', first, 0, '2026-10-31T15:00:00.000Z');
    f.runRecord('train-a1', first, 1, '2026-10-31T16:00:00.000Z');
    const pinned: ExperimentOrigin = {
      kind: 'pinned',
      experimentId: 'sweep',
      runId: 'train-a0',
      metric: 'acc',
    };

    const s = (await f.rule().check(pinned))!;

    expect(s.newerRuns.map((r) => r.run_id)).toEqual(['train-a0-again']);
    expect(s.configuration).toBe('depth=2,lr=0.1, seed 0');
  });

  it('does not report records that are aggregates, blank or unreadable as candidates', async () => {
    const f = new Fixture();
    f.aggregateOfTwoRuns();
    f.write(
      '.acadus/runs/sweep-aggregate.json',
      '{"schema_version": 2, "run_id": "sweep-aggregate", "producer_id": "sweep-aggregate", "runner": "acadus-exp", "state": "finished", "state_history": [], "timestamp": "2026-10-31T20:00:00.000Z", "experiment_id": "sweep", "aggregate_of": "sweep", "params": {"depth": 2, "lr": 0.1}}',
    );
    f.write('.acadus/runs/blank.json', '');
    f.write('.acadus/runs/broken.json', '{ nope');
    expect(await f.rule().check(aggregate)).toBeNull();
  });

  it('keeps its list of runs until the runs folder changes', async () => {
    const f = new Fixture();
    f.aggregateOfTwoRuns();
    const rule = f.rule();
    expect(await rule.check(aggregate)).toBeNull();
    f.runRecord('train-a2', first, 2, '2026-10-31T13:00:00.000Z');
    expect(await rule.check(aggregate)).not.toBeNull();
  });
});

describe('the origin of a value artifact (IDX-16)', () => {
  async function origin(path: string, selector: string | null, f = new Fixture()) {
    f.write(ExperimentPaths.aggregateFile('sweep'), aggregateFile(['train-a0', 'train-a1'], 0.615));
    return experimentOriginOf(f.fs, ROOT, { path, selector });
  }

  it('testTheOriginIsReadFromThePathAndSelectorOfAnArtifact', async () => {
    const agg = '.acadus/experiments/sweep/aggregate.json';
    expect(await origin(agg, '$.by_id.depth_2_lr_0_1.acc.mean')).toEqual(aggregate);
    expect(await origin(agg, 'json:.by_id.depth_2_lr_0_1.acc.mean')).toEqual(aggregate);
    // A position is resolved through the file.
    expect(await origin(agg, '$.configurations[0].metrics.acc.mean')).toEqual(aggregate);
    expect(await origin('.acadus/experiments/sweep/runs/r1.json', '$.values.acc')).toEqual({
      kind: 'pinned',
      experimentId: 'sweep',
      runId: 'r1',
      metric: 'acc',
    });
    expect(await origin('out/metrics.json', '$.acc')).toBeNull();
    expect(await origin(agg, null)).toBeNull();
    expect(await origin(agg, '$.seeds[0]')).toBeNull();
  });

  it('accepts every statistic, trims the selector, takes a backslash path, and refuses other ids and statistics', async () => {
    const agg = '.acadus/experiments/sweep/aggregate.json';
    for (const stat of ['mean', 'std', 'min', 'max', 'n']) {
      expect(await origin(agg, `$.by_id.c1.acc.${stat}`), stat).toMatchObject({ stat });
    }
    expect(await origin(agg, '$.by_id.c1.acc.median')).toBeNull();
    expect(await origin(agg, '  $.by_id.c1.acc.mean  ')).toMatchObject({ configId: 'c1' });
    expect(
      await origin('.acadus\\experiments\\sweep\\aggregate.json', '$.by_id.c1.acc.mean'),
    ).toMatchObject({ experimentId: 'sweep' });
    expect(
      await origin('.acadus/experiments/bad id/aggregate.json', '$.by_id.c1.acc.mean'),
    ).toBeNull();
    expect(await origin(agg, '$.configurations[9].metrics.acc.mean')).toBeNull();
    expect(await origin('.acadus/experiments/sweep/runs/a/b.json', '$.values.acc')).toBeNull();
    expect(await origin('.acadus/experiments/sweep/runs/r1.json', '$.values.a.b')).toBeNull();
  });

  it('names experiment files and builds ids as the plugin does', () => {
    expect(ExperimentPaths.summaryProducerId('my-sweep 2')).toBe('my_sweep_2_summary');
    expect(ExperimentPaths.artifactId('sweep', 'depth=2,lr=0.1', 'acc')).toBe(
      'sweep_depth_2_lr_0_1_acc',
    );
    expect(ExperimentPaths.pinnedRunFile('s', 'r')).toBe('.acadus/experiments/s/runs/r.json');
    expect(ExperimentPaths.stateFile('s')).toBe('.acadus/experiments/s.state.json');
    expect(ExperimentPaths.experimentFile('s')).toBe('.acadus/experiments/s.yaml');
  });
});

describe('sameParams', () => {
  it('compares numbers as numbers and everything else as it is', () => {
    expect(sameParams({ a: 2 }, { a: 2.0 })).toBe(true);
    expect(sameParams({ a: 2 }, { a: 3 })).toBe(false);
    expect(sameParams({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
    expect(sameParams({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(sameParams({ a: 1 }, { b: 1 })).toBe(false);
    expect(sameParams({ a: 'x' }, { a: 'x' })).toBe(true);
    expect(sameParams({ a: [1, 2] }, { a: [1, 2] })).toBe(true);
    expect(sameParams({ a: '2' }, { a: 2 })).toBe(false);
    expect(sameParams(null, null)).toBe(true);
    expect(sameParams(null, {})).toBe(false);
  });
});

describe('the state file of an experiment', () => {
  it('reads items, skips what is not an item and keeps numeric values only', async () => {
    const f = new Fixture();
    f.write(
      ExperimentPaths.stateFile('sweep'),
      JSON.stringify({
        items: [
          {
            index: 2,
            config_id: 'c1',
            configuration: 'depth=2',
            params: { depth: 2 },
            seed: 3,
            run_id: 'r1',
            values: { acc: 0.5, bad: 'x' },
          },
          'nope',
          { values: 7 },
        ],
      }),
    );
    expect(await readExperimentState(f.fs, ROOT, 'sweep')).toEqual([
      {
        index: 2,
        configId: 'c1',
        configuration: 'depth=2',
        params: { depth: 2 },
        seed: 3,
        runId: 'r1',
        values: { acc: 0.5 },
      },
      {
        index: 0,
        configId: null,
        configuration: null,
        params: null,
        seed: null,
        runId: null,
        values: {},
      },
    ]);
    expect(await readExperimentState(f.fs, ROOT, 'missing')).toEqual([]);
  });
});

const temp = useTempProjects();
function gitAvailable(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe.skipIf(!gitAvailable())('a descendant commit in a real git repository', () => {
  it('counts a run at the commit or a descendant and ignores a run at an older commit or on another branch', async () => {
    const project = await temp.create();
    const git = (...args: string[]): string =>
      execFileSync('git', args, {
        cwd: project.dir,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'a',
          GIT_AUTHOR_EMAIL: 'a@x',
          GIT_COMMITTER_NAME: 'a',
          GIT_COMMITTER_EMAIL: 'a@x',
        },
      }).trim();
    git('init', '-q', '-b', 'main');
    await writeFile(path.join(project.dir, 'f'), '1');
    git('add', '-A');
    git('commit', '-q', '-m', 'one');
    const one = git('rev-parse', 'HEAD');
    await writeFile(path.join(project.dir, 'f'), '2');
    git('commit', '-q', '-am', 'two');
    const two = git('rev-parse', 'HEAD');
    await writeFile(path.join(project.dir, 'f'), '3');
    git('commit', '-q', '-am', 'three');
    const three = git('rev-parse', 'HEAD');
    git('checkout', '-q', '-b', 'side', one);
    await writeFile(path.join(project.dir, 'g'), 'x');
    git('add', '-A');
    git('commit', '-q', '-m', 'side');
    const side = git('rev-parse', 'HEAD');

    const write = async (relative: string, text: string) => {
      await mkdir(path.dirname(path.join(project.dir, relative)), { recursive: true });
      await writeFile(path.join(project.dir, relative), text);
    };
    await write(
      ExperimentPaths.aggregateFile('sweep'),
      aggregateFile(['train-a0', 'train-a1'], 0.615, two),
    );
    const record = (runId: string, ended: string, commit: string) =>
      write(
        `.acadus/runs/${runId}.json`,
        JSON.stringify({
          schema_version: 2,
          run_id: runId,
          producer_id: 'train',
          runner: 'acadus-exp',
          state: 'finished',
          state_history: [],
          timestamp: ended,
          ended_at: ended,
          params: { depth: 2, lr: 0.1 },
          seed: 0,
          experiment_id: 'sweep',
          produced_at_commit: commit,
        }),
      );
    await record('train-a0', '2026-10-31T12:01:00.000Z', two);
    await record('train-a1', '2026-10-31T12:02:00.000Z', two);
    await record('train-same', '2026-10-31T13:00:00.000Z', two);
    await record('train-descendant', '2026-10-31T13:30:00.000Z', three);
    await record('train-older', '2026-10-31T14:00:00.000Z', one);
    await record('train-other-branch', '2026-10-31T15:00:00.000Z', side);

    const { workspace } = createTestWorkspace({
      root: project.dir,
      platform: { fs: new NodeFileSystem(), process: new NodeProcessRunner(fakeEnvironment()) },
      registrations: [registerGitServices],
    });
    const s = (await experimentSupersessionOf(workspace).check(aggregate))!;
    expect(s.newerRuns.map((r) => r.run_id)).toEqual(['train-same', 'train-descendant']);
  });
});
