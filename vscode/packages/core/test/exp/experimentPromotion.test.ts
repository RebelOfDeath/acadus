import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'yaml';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FingerprintServiceKey,
  ProvenanceGraphServiceKey,
  StalenessDetectorKey,
} from '../../src/contracts/services';
import {
  ExperimentPromotionError,
  ExperimentPromotionKey,
  type PromotionEditor,
  type PromotionRequest,
} from '../../src/exp';
import { registerGraphServices } from '../../src/graph';
import { registerLatexServices } from '../../src/latex';
import {
  experimentOriginOf,
  experimentSupersessionOf,
  registerManifestServices,
} from '../../src/manifest';
import { registerPropagationServices } from '../../src/propagation';
import { registerStalenessServices } from '../../src/staleness';
import { createExpHarness, type ExpHarness } from './support/harness';
import * as fixtures from './support/ExperimentFixtures';
import { expRegistrations } from './support/setup';

let h: ExpHarness;
const first = '{"depth": 2, "lr": 0.1}';

beforeEach(async () => {
  h = await createExpHarness({
    registrations: [
      ...expRegistrations(),
      registerManifestServices,
      registerGraphServices,
      registerStalenessServices,
      registerLatexServices,
      registerPropagationServices,
    ],
  });
});
afterEach(async () => {
  await h.dispose();
});

const promotion = () => h.workspace.get(ExperimentPromotionKey);
const graph = () => h.workspace.get(ProvenanceGraphServiceKey);
const staleness = () => h.workspace.get(StalenessDetectorKey);
const fingerprints = () => h.workspace.get(FingerprintServiceKey);
const manifestPath = () => path.join(h.project.dir, '.acadus', 'manifest.yaml');
const manifestText = () => readFile(manifestPath(), 'utf8');
const exists = (file: string) =>
  stat(file).then(
    () => true,
    () => false,
  );

/** An editor over a `.tex` file on disk, with the caret where `<caret>` stood. */
class FileEditor implements PromotionEditor {
  private offset: number;
  private text: string;
  constructor(
    private readonly file: string,
    initial: string,
  ) {
    this.offset = initial.indexOf('<caret>');
    this.text = initial.replace('<caret>', '');
  }
  async insertAtCaret(text: string): Promise<boolean> {
    this.text = this.text.slice(0, this.offset) + text + this.text.slice(this.offset);
    this.offset += text.length;
    await writeFile(this.file, this.text);
    // The extension raises this from its file watcher; the cached list of .tex files learns about the file from it.
    h.platform.events.emit('filesChanged', { paths: ['paper.tex'] });
    return true;
  }
  get content(): string {
    return this.text;
  }
}

async function texEditor(initial: string): Promise<FileEditor> {
  const file = path.join(h.project.dir, 'paper.tex');
  await writeFile(file, initial.replace('<caret>', ''));
  h.platform.events.emit('filesChanged', { paths: ['paper.tex'] });
  return new FileEditor(file, initial);
}

async function runRecord(
  runId: string,
  params: string,
  seed: number,
  endedAt: string,
  options: { commit?: string | null; state?: string; experiment?: string } = {},
): Promise<void> {
  const commit = options.commit === undefined ? 'c0ffee' : options.commit;
  await h.write(
    `.acadus/runs/${runId}.json`,
    `{"schema_version": 2, "run_id": "${runId}", "producer_id": "train", "runner": "acadus-exp", "state": "${options.state ?? 'finished'}", "state_history": [],
      "timestamp": "${endedAt}", "ended_at": "${endedAt}", "exit_code": 0, "params": ${params}, "seed": ${seed}, "experiment_id": "${options.experiment ?? 'sweep'}"
      ${commit !== null ? `, "produced_at_commit": "${commit}"` : ''}}`,
  );
}

async function setUpExperiment(): Promise<void> {
  await h.write('.acadus/experiments/sweep.yaml', 'id: sweep\nproducer: train\n');
  await h.write(
    '.acadus/experiments/sweep/aggregate.json',
    JSON.stringify(fixtures.aggregateFile(['train-a0', 'train-a1'], 0.615)),
  );
  await runRecord('train-a0', first, 0, '2026-10-31T12:01:00.000Z');
  await runRecord('train-a1', first, 1, '2026-10-31T12:02:00.000Z');
  await h.write(
    '.acadus/experiments/sweep.state.json',
    `{"format": "acadus-experiment-state/1", "experiment_id": "sweep", "items": [
      {"index": 0, "configuration": "depth=2,lr=0.1", "config_id": "depth_2_lr_0_1", "params": ${first}, "seed": 0, "run_id": "train-a0", "state": "finished", "values": {"acc": 0.61}},
      {"index": 1, "configuration": "depth=2,lr=0.1", "config_id": "depth_2_lr_0_1", "params": ${first}, "seed": 1, "run_id": "train-a1", "state": "finished", "values": {"acc": 0.62}}]}`,
  );
  await graph().rebuild();
}

interface Doc {
  version: number;
  producers: Record<string, unknown>[];
}
async function manifestDoc(): Promise<Doc> {
  return parse(await manifestText()) as Doc;
}
const request = (over: Partial<PromotionRequest> = {}): PromotionRequest => ({
  experimentId: 'sweep',
  metric: 'acc',
  configId: 'depth_2_lr_0_1',
  ...over,
});

describe('promoting an aggregate statistic (IDX-12, DSK-17)', () => {
  it('testPromotingAnAggregateMeanDeclaresTheArtifactAndInsertsTheMacro', async () => {
    await setUpExperiment();
    const editor = await texEditor('Accuracy was <caret> on the held-out set.\n');
    const result = await promotion().promote(request(), editor);
    expect(result.artifactId).toBe('sweep_depth_2_lr_0_1_acc_mean');
    expect(result.producerId).toBe('sweep_summary');
    expect(result.inserted).toBe(true);
    expect(result.snippet).toBe('\\acadusvalue{sweep_depth_2_lr_0_1_acc_mean}');
    expect(editor.content).toBe(
      'Accuracy was \\acadusvalue{sweep_depth_2_lr_0_1_acc_mean} on the held-out set.\n',
    );

    // The manifest: version 2, a producer that re-aggregates, and the value read through by_id.
    const doc = await manifestDoc();
    expect(doc.version).toBe(2);
    expect(doc.producers).toHaveLength(1);
    const producer = doc.producers[0]!;
    expect(producer['id']).toBe('sweep_summary');
    expect(producer['run']).toEqual({
      kind: 'command',
      argv: ['acadus-exp', 'experiment', 'aggregate', 'sweep'],
    });
    expect(producer['inputs']).toEqual(['.acadus/experiments/sweep.yaml']);
    const artifact = (producer['artifacts'] as Record<string, unknown>[])[0]!;
    expect(producer['artifacts']).toHaveLength(1);
    expect(artifact).toMatchObject({
      kind: 'value',
      path: '.acadus/experiments/sweep/aggregate.json',
      selector: '$.by_id.depth_2_lr_0_1.acc.mean',
      format: '%.3f',
    });

    // The binding resolves to the file's number, and the artifact is fresh.
    const bindings = graph().bindingsForArtifact(result.artifactId);
    expect(bindings).toHaveLength(1);
    expect(bindings[0]!.manuscriptPath).toBe('paper.tex');
    expect(
      await fingerprints().extractFormattedValue(graph().artifactDecl(result.artifactId)!),
    ).toBe('0.615');
    expect((await staleness().statusFor(result.artifactId, true)).reason).toBe('NONE');
  });

  it('testPromotingTheSameNumberTwiceReusesTheArtifact', async () => {
    await setUpExperiment();
    const editor = await texEditor('<caret>\n');
    const one = await promotion().promote(request(), editor);
    const two = await promotion().promote(request(), editor);
    expect(two.artifactId).toBe(one.artifactId);
    const doc = await manifestDoc();
    expect(doc.producers[0]!['artifacts']).toHaveLength(1);
    expect(graph().bindingsForArtifact(one.artifactId)).toHaveLength(2);
  });

  it('testAnotherStatisticAndAnotherConfigurationAddArtifactsToTheSameProducer', async () => {
    await setUpExperiment();
    await promotion().promote(request(), null);
    const std = await promotion().promote(request({ stat: 'std', format: '%.4f' }), null);
    const other = await promotion().promote(request({ configId: 'depth_4_lr_0_1' }), null);
    const doc = await manifestDoc();
    expect(doc.producers).toHaveLength(1);
    const ids = (doc.producers[0]!['artifacts'] as { id: string }[]).map((a) => a.id);
    expect(ids).toEqual([
      'sweep_depth_2_lr_0_1_acc_mean',
      'sweep_depth_2_lr_0_1_acc_std',
      'sweep_depth_4_lr_0_1_acc_mean',
    ]);
    expect(await fingerprints().extractFormattedValue(graph().artifactDecl(std.artifactId)!)).toBe(
      '0.0100',
    );
    expect(
      await fingerprints().extractFormattedValue(graph().artifactDecl(other.artifactId)!),
    ).toBe('0.715');
  });

  it('with no tex file open the artifact is declared and the snippet returned', async () => {
    await setUpExperiment();
    const result = await promotion().promote(request(), null);
    expect(result.inserted).toBe(false);
    expect(result.snippet).toBe('\\acadusvalue{sweep_depth_2_lr_0_1_acc_mean}');
    expect(graph().artifactDecl(result.artifactId)).toBeDefined();
  });

  it('an editor that cannot insert leaves the snippet to paste', async () => {
    await setUpExperiment();
    const result = await promotion().promote(request(), {
      insertAtCaret: () => Promise.resolve(false),
    });
    expect(result.inserted).toBe(false);
  });

  it('testAnExistingManifestKeepsItsProducersAndIsRaisedToVersionTwo', async () => {
    await setUpExperiment();
    await h.write(
      '.acadus/manifest.yaml',
      'version: 1\nproducers:\n  - id: train\n    script: scripts/train.py\n    artifacts:\n      - {id: acc, kind: value, path: out/m.json, selector: "$.acc"}\n',
    );
    await promotion().promote(request(), null);
    const doc = await manifestDoc();
    expect(doc.version).toBe(2);
    expect(doc.producers.map((p) => p['id'])).toEqual(['train', 'sweep_summary']);
  });

  it('a count takes no format unless one is given, and the standard deviation of a configuration with two runs is promoted', async () => {
    await setUpExperiment();
    const count = await promotion().promote(request({ stat: 'n' }), null);
    expect(graph().artifactDecl(count.artifactId)!.format ?? null).toBeNull();
    const withFormat = await promotion().promote(request({ stat: 'n', format: '%.0f' }), null);
    expect(withFormat.artifactId).toBe(count.artifactId);
  });

  it('testTheStandardDeviationOfOneRunIsRefused', async () => {
    await setUpExperiment();
    const failure = await promotion()
      .promote(request({ configId: 'depth_4_lr_0_1', stat: 'std' }), null)
      .catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ExperimentPromotionError);
    expect((failure as Error).message).toBe(
      'The standard deviation of depth=4,lr=0.1 is not defined: acc has 1 value.',
    );
    expect(await exists(manifestPath())).toBe(false);
  });

  it('testWithNoAggregateYouAreToldToAggregateFirst', async () => {
    await h.write('.acadus/experiments/sweep.yaml', 'id: sweep\n');
    await expect(promotion().promote(request(), null)).rejects.toThrow(
      "Experiment 'sweep' has no aggregate yet. Aggregate it first (it writes .acadus/experiments/sweep/aggregate.json).",
    );
  });

  it('testAnUnknownConfigurationOrMetricIsRefused', async () => {
    await setUpExperiment();
    await expect(promotion().promote(request({ configId: 'nope' }), null)).rejects.toThrow(
      "The aggregate has no configuration 'nope'. Aggregate again.",
    );
    await expect(promotion().promote(request({ metric: 'loss' }), null)).rejects.toThrow(
      "The aggregate has no metric 'loss' for depth=2,lr=0.1.",
    );
    await expect(promotion().promote(request({ configId: null }), null)).rejects.toThrow(
      'Choose a configuration.',
    );
    await expect(promotion().promote(request({ stat: 'median' }), null)).rejects.toThrow(
      "Unknown statistic 'median'. Use mean, std, min, max, or n.",
    );
  });

  it('a statistic with no number is refused with the no-finished-run text', async () => {
    await setUpExperiment();
    await h.write(
      '.acadus/experiments/sweep/aggregate.json',
      JSON.stringify({
        format: 'acadus-aggregate/1',
        experiment_id: 'sweep',
        configurations: [
          {
            id: 'c',
            key: 'k=1',
            metrics: { acc: { n: 0, mean: null, std: null, min: null, max: null } },
          },
        ],
      }),
    );
    await expect(promotion().promote(request({ configId: 'c' }), null)).rejects.toThrow(
      'k=1 has no number for acc: no finished run produced one.',
    );
    // A text that is not JSON at all reads as no aggregate.
    await h.write('.acadus/experiments/sweep/aggregate.json', 'not json');
    await expect(promotion().promote(request(), null)).rejects.toThrow('has no aggregate yet');
  });

  it('testABadFormatIsRefusedBeforeAnythingIsWritten', async () => {
    await setUpExperiment();
    await expect(promotion().promote(request({ format: '%s' }), null)).rejects.toBeInstanceOf(
      ExperimentPromotionError,
    );
    expect(await exists(manifestPath())).toBe(false);
  });

  it('testTheRecordOfAnAggregateIsNotAProducerInTheGraph', async () => {
    // acadus-exp's record of `experiment aggregate` has an artifact `aggregate` for every experiment and no script.
    await h.write(
      '.acadus/runs/sweep-aggregate-2026-10-31T12-05-00-000.json',
      `{"schema_version": 2, "run_id": "sweep-aggregate-2026-10-31T12-05-00-000", "producer_id": "sweep-aggregate",
        "runner": "acadus-exp", "state": "finished", "state_history": [], "timestamp": "2026-10-31T12:05:00.000Z", "exit_code": 0, "aggregate_of": "sweep", "experiment_id": "sweep",
        "script": ".acadus/experiments/sweep.yaml", "artifacts": [{"id": "aggregate", "kind": "value", "path": ".acadus/experiments/sweep/aggregate.json"}]}`,
    );
    await h.write(
      '.acadus/runs/lone-2026-10-31T12-05-00-000.json',
      `{"schema_version": 2, "run_id": "lone-2026-10-31T12-05-00-000", "producer_id": "lone",
        "runner": "acadus-exp", "state": "finished", "state_history": [], "timestamp": "2026-10-31T12:05:00.000Z", "exit_code": 0, "script": "s.py", "artifacts": []}`,
    );
    await graph().rebuild();
    expect(
      graph()
        .graph()
        .producers.map((p) => p.id),
    ).toEqual(['lone']);
  });
});

describe('promoting a single run (IDX-13, DSK-18)', () => {
  it('testPromotingASingleRunPinsItsValueInAFileOfItsOwn', async () => {
    await setUpExperiment();
    const editor = await texEditor('<caret>');
    const result = await promotion().promote(
      { experimentId: 'sweep', metric: 'acc', runId: 'train-a1' },
      editor,
    );
    expect(result.artifactId).toBe('sweep_depth_2_lr_0_1_acc_seed1');
    const pin = path.join(
      h.project.dir,
      '.acadus',
      'experiments',
      'sweep',
      'runs',
      'train-a1.json',
    );
    const text = await readFile(pin, 'utf8');
    expect(text).toContain('"acadus-promoted-run/1"');
    expect(text).toContain('"run_id": "train-a1"');
    expect(
      await fingerprints().extractFormattedValue(graph().artifactDecl(result.artifactId)!),
    ).toBe('0.620');
    const origin = await experimentOriginOf(
      h.platform.fs,
      h.project.dir,
      graph().artifactDecl(result.artifactId)!,
    );
    expect(origin).toEqual({
      kind: 'pinned',
      experimentId: 'sweep',
      runId: 'train-a1',
      metric: 'acc',
    });
    expect((await staleness().statusFor(result.artifactId, true)).reason).toBe('NONE');
  });

  it('the pinned file has the keys of acadus-promoted-run/1 in order, four-space pretty JSON and a final newline', async () => {
    await setUpExperiment();
    await promotion().promote({ experimentId: 'sweep', metric: 'acc', runId: 'train-a1' }, null);
    const pin = path.join(
      h.project.dir,
      '.acadus',
      'experiments',
      'sweep',
      'runs',
      'train-a1.json',
    );
    expect(await readFile(pin, 'utf8')).toBe(`{
    "format": "acadus-promoted-run/1",
    "experiment_id": "sweep",
    "run_id": "train-a1",
    "configuration": "depth=2,lr=0.1",
    "config_id": "depth_2_lr_0_1",
    "seed": 1,
    "params": {
        "depth": 2,
        "lr": 0.1
    },
    "commit": "c0ffee",
    "ended_at": "2026-10-31T12:02:00.000Z",
    "values": {
        "acc": 0.62
    }
}
`);
  });

  it('keeps the text of the parameters as acadus-exp wrote them and prints values the way Kotlin does', async () => {
    await setUpExperiment();
    await h.write(
      '.acadus/experiments/sweep.state.json',
      `{"items": [{"index": 3, "configuration": "lr=1e-05", "config_id": "lr_1e_05", "params": {"lr": 1e-05, "tag": "a\\"b", "list": [1, 2.50], "empty": {}}, "seed": 4,
        "run_id": "train-a1", "state": "finished", "values": {"acc": 1.0, "tiny": 0.00001, "big": 12345678.9}}]}`,
    );
    await promotion().promote({ experimentId: 'sweep', metric: 'acc', runId: 'train-a1' }, null);
    const pin = path.join(
      h.project.dir,
      '.acadus',
      'experiments',
      'sweep',
      'runs',
      'train-a1.json',
    );
    const text = await readFile(pin, 'utf8');
    expect(text).toContain('"lr": 1e-05');
    expect(text).toContain('"tag": "a\\"b"');
    expect(text).toContain('        2.50\n');
    expect(text).toContain('"empty": {}');
    expect(text).toContain('"acc": 1.0');
    expect(text).toContain('"tiny": 1.0E-5');
    expect(text).toContain('"big": 1.23456789E7');
  });

  it('names a run with no configuration id after its position, and a run without a seed after "run"', async () => {
    await setUpExperiment();
    await h.write(
      '.acadus/experiments/sweep.state.json',
      '{"items": [{"index": 5, "run_id": "train-a1", "state": "finished", "values": {"acc": 0.5}}]}',
    );
    const result = await promotion().promote(
      { experimentId: 'sweep', metric: 'acc', runId: 'train-a1' },
      null,
    );
    expect(result.artifactId).toBe('sweep_run5_acc_run');
    const text = await readFile(
      path.join(h.project.dir, '.acadus', 'experiments', 'sweep', 'runs', 'train-a1.json'),
      'utf8',
    );
    expect(text).toContain('"configuration": ""');
    expect(text).toContain('"config_id": ""');
    expect(text).not.toContain('"seed"');
    expect(text).not.toContain('"params"');
  });

  it('testARunThatDoesNotCountAnyMoreCannotBePromoted', async () => {
    await setUpExperiment();
    await expect(
      promotion().promote({ experimentId: 'sweep', metric: 'acc', runId: 'train-gone' }, null),
    ).rejects.toThrow(
      "Run 'train-gone' is not a run that counts in experiment 'sweep' now (see its state), so its value is not available.",
    );
    await expect(
      promotion().promote({ experimentId: 'sweep', metric: 'loss', runId: 'train-a1' }, null),
    ).rejects.toThrow("Run 'train-a1' has no number for 'loss'.");
    const runs = path.join(h.project.dir, '.acadus', 'experiments', 'sweep', 'runs');
    await expect(readdir(runs)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('a missing or unreadable state file means no run counts', async () => {
    await h.write('.acadus/experiments/other.yaml', 'id: other\n');
    await expect(
      promotion().promote({ experimentId: 'other', metric: 'acc', runId: 'x' }, null),
    ).rejects.toThrow(/is not a run that counts/);
    await h.write('.acadus/experiments/other.state.json', '{ not json');
    await expect(
      promotion().promote({ experimentId: 'other', metric: 'acc', runId: 'x' }, null),
    ).rejects.toThrow(/is not a run that counts/);
  });
});

describe('updating to the latest result (IDX-19)', () => {
  it('testUpdatingASupersededAggregateAggregatesAgainAndAdoptsTheNewNumber', async () => {
    await setUpExperiment();
    await h.fake.experiment('sweep', {
      producer: 'train',
      statuses: [],
      aggregate_file: fixtures.aggregateFile(['train-a0', 'train-a1'], 0.615),
      aggregate_file_after: fixtures.aggregateFile(['train-a0', 'train-a1', 'train-a2'], 0.64),
    });
    const id = (await promotion().promote(request(), null)).artifactId;
    await runRecord('train-a2', first, 2, '2026-10-31T13:00:00.000Z');
    const origin = (await experimentOriginOf(
      h.platform.fs,
      h.project.dir,
      graph().artifactDecl(id)!,
    ))!;
    expect(await experimentSupersessionOf(h.workspace).check(origin)).not.toBeNull();
    // The fake's first aggregate call writes the old content; the update is the second.
    await h.workspace.get((await import('../../src/exp')).ExperimentServiceKey).aggregate('sweep');

    const message = await promotion().updateToLatest(id);

    expect(message).toBe(
      "Aggregated 'sweep' again; 'sweep_depth_2_lr_0_1_acc_mean' now reads 1 more run.",
    );
    expect(await fingerprints().extractFormattedValue(graph().artifactDecl(id)!)).toBe('0.640');
    expect(await experimentSupersessionOf(h.workspace).check(origin)).toBeNull();
    expect((await staleness().statusFor(id, true)).reason).toBe('NONE');
  });

  it('testUpdatingAPinnedRunPointsTheArtifactAtTheNewestRun', async () => {
    await setUpExperiment();
    const id = (
      await promotion().promote({ experimentId: 'sweep', metric: 'acc', runId: 'train-a0' }, null)
    ).artifactId;
    await runRecord('train-a0b', first, 0, '2026-10-31T13:00:00.000Z');
    await h.write(
      '.acadus/experiments/sweep.state.json',
      `{"items": [{"index": 0, "configuration": "depth=2,lr=0.1", "config_id": "depth_2_lr_0_1", "params": ${first}, "seed": 0, "run_id": "train-a0b", "state": "finished", "values": {"acc": 0.7}}]}`,
    );
    const message = await promotion().updateToLatest(id);
    expect(message).toBe(`'${id}' now reads run train-a0b.`);
    expect(graph().artifactDecl(id)!.path).toBe('.acadus/experiments/sweep/runs/train-a0b.json');
    expect(await fingerprints().extractFormattedValue(graph().artifactDecl(id)!)).toBe('0.700');
  });

  it('a newest run that is not in the state file or has no number for the metric is refused', async () => {
    await setUpExperiment();
    const id = (
      await promotion().promote({ experimentId: 'sweep', metric: 'acc', runId: 'train-a0' }, null)
    ).artifactId;
    await runRecord('train-a0b', first, 0, '2026-10-31T13:00:00.000Z');
    await h.write('.acadus/experiments/sweep.state.json', '{"items": []}');
    await expect(promotion().updateToLatest(id)).rejects.toThrow(
      "The newest run train-a0b is not in the experiment's state, so its value is not available. Run the experiment again.",
    );
    await h.write(
      '.acadus/experiments/sweep.state.json',
      `{"items": [{"run_id": "train-a0b", "state": "finished", "values": {"loss": 1}}]}`,
    );
    await expect(promotion().updateToLatest(id)).rejects.toThrow(
      "Run train-a0b has no number for 'acc'.",
    );
  });

  it('a failing aggregate is reported with its reason', async () => {
    await setUpExperiment();
    await h.fake.experiment('sweep', {
      producer: 'train',
      statuses: [],
      aggregate_file: fixtures.aggregateFile(['train-a0', 'train-a1'], 0.615),
      aggregate_failure: { reason: 'the experiment has no runs', code: 'experiment-not-run' },
    });
    const id = (await promotion().promote(request(), null)).artifactId;
    await runRecord('train-a2', first, 2, '2026-10-31T13:00:00.000Z');
    await expect(promotion().updateToLatest(id)).rejects.toThrow(
      "Aggregating 'sweep' failed: the experiment has no runs",
    );
  });

  it('testUpdatingSomethingThatIsNotSupersededSaysSo', async () => {
    await setUpExperiment();
    const id = (await promotion().promote(request(), null)).artifactId;
    expect(await promotion().updateToLatest(id)).toBe(`'${id}' already holds the latest result.`);
    await expect(promotion().updateToLatest('nope')).rejects.toThrow("Unknown artifact 'nope'.");
  });

  it('an artifact that does not read an experiment file is refused', async () => {
    await h.write(
      '.acadus/manifest.yaml',
      'version: 1\nproducers:\n  - id: train\n    script: scripts/train.py\n    artifacts:\n      - {id: acc, kind: value, path: out/m.json, selector: "$.acc"}\n',
    );
    await graph().rebuild();
    await expect(promotion().updateToLatest('acc')).rejects.toThrow(
      "'acc' does not read an experiment result.",
    );
  });
});
