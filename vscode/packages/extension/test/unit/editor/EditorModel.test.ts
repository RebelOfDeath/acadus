import { describe, expect, it } from 'vitest';
import {
  type ArtifactDecl,
  FingerprintServiceKey,
  GitHeadKey,
  type GitHead,
  type FingerprintService,
  type Fingerprint,
  type Producer,
  type ProvenanceGraph,
  ProvenanceGraphServiceKey,
  type ProvenanceGraphService,
  type StaleStatus,
  StalenessDetectorKey,
  type StalenessDetector,
} from '@acadus/core';
import { createTestWorkspace } from '@acadus/core/testing';
import { EditorModel, REFRESH_DEBOUNCE_MS } from '../../../src/editor/EditorModel';

function producer(id: string, artifacts: ArtifactDecl[]): Producer {
  return {
    id,
    script: `scripts/${id}.py`,
    interpreter: 'project',
    inputs: ['data/in.csv'],
    artifacts,
    args: [],
    env: {},
    tests: [],
  };
}

const ACC: ArtifactDecl = {
  id: 'acc',
  kind: 'value',
  path: 'results/m.json',
  selector: '$.acc',
  format: '.2f',
};
const FIG: ArtifactDecl = { id: 'fig', kind: 'figure', path: 'figures/f.pdf' };

function fixture(
  options: { stale?: StaleStatus[]; extract?: (a: ArtifactDecl) => string | undefined } = {},
) {
  const fingerprint: Fingerprint = {
    producerId: 'train',
    inputsHash: 'h',
    outputsHash: {},
    producedAtCommit: 'abc',
    producedAtIso: '2026-11-20T10:00:00Z',
    producedDirty: false,
    fingerprintVersion: 2,
  };
  const graph: ProvenanceGraph = {
    producers: [producer('train', [ACC, FIG])],
    bindings: [],
    fingerprints: { train: fingerprint },
  };
  const state = { stale: options.stale ?? [], extracts: 0 };
  const graphService = { graph: () => graph } as unknown as ProvenanceGraphService;
  const detector = { lastKnownStale: () => state.stale } as unknown as StalenessDetector;
  const fingerprints = {
    extractFormattedValue: (artifact: ArtifactDecl) => {
      state.extracts += 1;
      return Promise.resolve(options.extract ? options.extract(artifact) : '0.92');
    },
  } as unknown as FingerprintService;
  const created = createTestWorkspace({
    files: { '/project/results/m.json': '{"acc": 0.92}', '/project/figures/f.pdf': 'pdf' },
    registrations: [
      (registry) => {
        registry.register(ProvenanceGraphServiceKey, () => graphService);
        registry.register(StalenessDetectorKey, () => detector);
        registry.register(FingerprintServiceKey, () => fingerprints);
      },
    ],
  });
  return { ...created, state, model: new EditorModel(created.workspace) };
}

describe('EditorModel', () => {
  it('builds the view of every artifact: producer, inputs, freshness, value and fingerprint', async () => {
    const { model } = fixture({ stale: [{ artifactId: 'fig', reason: 'OUTPUT_MISSING' }] });
    await model.refresh();
    const { artifacts } = model.snapshot();
    expect(artifacts.get('acc')).toMatchObject({
      kind: 'value',
      producerId: 'train',
      producerSummary: 'scripts/train.py',
      inputs: ['data/in.csv'],
      reason: 'NONE',
      value: '0.92',
      fingerprint: { commit: 'abc', producedAt: '2026-11-20T10:00:00Z' },
    });
    expect(artifacts.get('fig')).toMatchObject({
      kind: 'figure',
      reason: 'OUTPUT_MISSING',
      value: undefined,
    });
  });

  it('leaves the value out when the output file is missing or the lookup fails', async () => {
    const missing = fixture();
    await missing.platform.fs.remove('/project/results/m.json', { force: true });
    await missing.model.refresh();
    expect(missing.model.snapshot().artifacts.get('acc')?.value).toBeUndefined();

    const failing = fixture({
      extract: () => {
        throw new Error('bad selector');
      },
    });
    await failing.model.refresh();
    expect(failing.model.snapshot().artifacts.get('acc')?.value).toBeUndefined();
  });

  it('caches a value until its output file changes', async () => {
    const { model, state, platform } = fixture();
    await model.refresh();
    await model.refresh();
    expect(state.extracts).toBe(1);
    platform.fs.setFile('/project/results/m.json', '{"acc": 0.5, "other": 1}');
    await model.refresh();
    expect(state.extracts).toBe(2);
  });

  it('recomputes once after a burst of events, after the debounce', async () => {
    const { model, platform } = fixture();
    await model.start();
    let heard = 0;
    model.onDidChange(() => (heard += 1));
    for (let i = 0; i < 5; i += 1) platform.events.emit('stalenessUpdated', { statuses: [] });
    await platform.clock.advance(REFRESH_DEBOUNCE_MS - 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(heard).toBe(0);
    await platform.clock.advance(1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(heard).toBe(1);
  });

  it('reacts to graph, staleness, propagation, run and experiment events and to an output file change', async () => {
    const { model, platform } = fixture();
    await model.start();
    const versions: number[] = [];
    model.onDidChange((s) => versions.push(s.version));
    for (const emit of [
      () => platform.events.emit('graphRebuilt'),
      () => platform.events.emit('propagationCompleted'),
      () => platform.events.emit('runsChanged'),
      () => platform.events.emit('experimentsChanged', {}),
      () => platform.events.emit('filesChanged', { paths: ['results/m.json'] }),
      () =>
        platform.events.emit('filesChanged', { paths: ['.acadus/experiments/e/aggregate.json'] }),
    ]) {
      const before = versions.length;
      emit();
      await platform.clock.advance(REFRESH_DEBOUNCE_MS);
      await model.refresh();
      expect(versions.length).toBeGreaterThan(before);
    }
  });

  it('ignores a change of a file that holds no output', async () => {
    const { model, platform } = fixture();
    await model.start();
    let heard = 0;
    model.onDidChange(() => (heard += 1));
    platform.events.emit('filesChanged', { paths: ['paper/main.tex', 'notes.md'] });
    await platform.clock.advance(REFRESH_DEBOUNCE_MS * 2);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(heard).toBe(0);
    platform.events.emit('filesChanged', { paths: ['figures/f.pdf'] });
    await platform.clock.advance(REFRESH_DEBOUNCE_MS);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(heard).toBe(1);
  });

  it('ignores events until it is started, and marks the first snapshot ready', async () => {
    const { model, platform } = fixture();
    expect(model.snapshot().ready).toBe(false);
    platform.events.emit('graphRebuilt');
    await platform.clock.advance(REFRESH_DEBOUNCE_MS * 2);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(model.snapshot().version).toBe(0);
    await model.start();
    expect(model.snapshot().ready).toBe(true);
  });

  it('gives an empty snapshot without a graph service and stops after dispose', async () => {
    const { workspace } = createTestWorkspace();
    const empty = new EditorModel(workspace);
    await empty.refresh();
    expect(empty.snapshot().artifacts.size).toBe(0);
    expect(empty.snapshot().ready).toBe(false);
    empty.dispose();
    await empty.refresh();
    expect(empty.snapshot().version).toBe(1);
  });
});

describe('EditorModel and the superseded result rule (MAN-26, IDX-17)', () => {
  const first = '{"depth": 2, "lr": 0.1}';
  const aggregate = (runIds: string[]) => {
    const quoted = runIds.map((id) => `"${id}"`).join(',');
    return `{"format": "acadus-aggregate/1", "experiment_id": "sweep", "producer": "train", "commit": "c0ffee", "target": "local",
      "tests": [], "seeds": [0, 1], "metrics": ["acc"], "configurations": [
      {"id": "depth_2_lr_0_1", "key": "depth=2,lr=0.1", "params": ${first}, "runs": {}, "run_ids": [${quoted}],
       "metrics": {"acc": {"n": 2, "mean": 0.615, "std": 0.01, "min": 0.6, "max": 0.63, "run_ids": [${quoted}]}}}],
      "by_id": {"depth_2_lr_0_1": {"acc": {"n": 2, "mean": 0.615}}}}`;
  };
  const record = (id: string, endedAt: string, state = 'finished') =>
    `{"schema_version": 2, "run_id": "${id}", "producer_id": "train", "runner": "acadus-exp", "state": "${state}", "state_history": [],
      "timestamp": "${endedAt}", "ended_at": "${endedAt}", "exit_code": 0, "params": ${first}, "seed": 0, "experiment_id": "sweep", "produced_at_commit": "c0ffee"}`;

  function experimentFixture(withNewerRun: boolean) {
    const artifact: ArtifactDecl = {
      id: 'sweep_acc',
      kind: 'value',
      path: '.acadus/experiments/sweep/aggregate.json',
      selector: '$.by_id.depth_2_lr_0_1.acc.mean',
      format: '.3f',
    };
    const files: Record<string, string> = {
      '/project/.acadus/experiments/sweep/aggregate.json': aggregate(['train-a0', 'train-a1']),
      '/project/.acadus/runs/train-a0.json': record('train-a0', '2026-10-31T12:01:00.000Z'),
      '/project/.acadus/runs/train-a1.json': record('train-a1', '2026-10-31T12:02:00.000Z'),
    };
    if (withNewerRun) {
      files['/project/.acadus/runs/train-a2.json'] = record('train-a2', '2026-10-31T13:00:00.000Z');
    }
    const graph: ProvenanceGraph = {
      producers: [producer('sweep_summary', [artifact])],
      bindings: [],
      fingerprints: {},
    };
    const git: GitHead = { isAncestor: () => Promise.resolve(true) } as unknown as GitHead;
    const created = createTestWorkspace({
      files,
      registrations: [
        (registry) => {
          registry.register(ProvenanceGraphServiceKey, () => ({ graph: () => graph }) as never);
          registry.register(StalenessDetectorKey, () => ({ lastKnownStale: () => [] }) as never);
          registry.register(
            FingerprintServiceKey,
            () => ({ extractFormattedValue: () => Promise.resolve('0.615') }) as never,
          );
          registry.register(GitHeadKey, () => git);
        },
      ],
    });
    return new EditorModel(created.workspace);
  }

  it('carries the warning text of a value whose aggregate a newer finished run supersedes', async () => {
    const model = experimentFixture(true);
    await model.refresh();
    expect(model.snapshot().artifacts.get('sweep_acc')?.superseded).toBe(
      "This value comes from experiment 'sweep', configuration depth=2,lr=0.1, but 1 newer finished run of that configuration exists (the latest ended 2026-10-31T13:00:00.000Z).",
    );
  });

  it('has no warning when every finished run is cited', async () => {
    const model = experimentFixture(false);
    await model.refresh();
    expect(model.snapshot().artifacts.get('sweep_acc')?.superseded).toBeUndefined();
  });

  it('does not look at a value that does not read an experiment file', async () => {
    const { model } = fixture();
    await model.refresh();
    expect(model.snapshot().artifacts.get('acc')?.superseded).toBeUndefined();
  });
});
