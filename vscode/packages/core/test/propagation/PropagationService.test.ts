import { describe, expect, it } from 'vitest';
import { CancellationTokenSource, NO_OPERATION, operation } from '../../src/contracts';
import type { Fingerprint } from '../../src/model/provenance';
import {
  figureArtifact,
  producer,
  propagationFixture,
  type PropagationFixture,
  valueArtifact,
} from './fakes';

const MANIFEST_PRODUCER = producer(
  'train',
  'scripts/train.py',
  [
    figureArtifact('fig_loss', 'figures/loss.png'),
    valueArtifact('acc', 'results/metrics.json', '$.accuracy', '.2%'),
  ],
  ['data/raw.csv', 'scripts/train.py'],
);

const MAIN_TEX = [
  '\\documentclass{article}',
  '\\usepackage{graphicx}',
  '\\usepackage{acadus}',
  '\\begin{document}',
  '\\begin{figure}',
  '% acadus:figure id=fig_loss',
  '\\includegraphics{figures/loss.png}',
  '\\caption{Training loss}',
  '\\end{figure}',
  '',
  'The model reached an accuracy of \\acadusvalue{acc} on the held-out set.',
  '\\end{document}',
].join('\n');

const FILES = {
  'scripts/train.py': "print('train')",
  'data/raw.csv': 'x,y\n1,2',
  'figures/loss.png': 'old-image-data',
  'results/metrics.json': '{"accuracy": 0.924}',
  'paper/main.tex': MAIN_TEX,
};

/** The fake script rewrites the figure and the metrics, as the Kotlin fake execution does. */
function trainFixture(accuracy = '0.9385'): PropagationFixture {
  return propagationFixture(FILES, [MANIFEST_PRODUCER], (f) => {
    f.execution.handler = async () => {
      await f.write('figures/loss.png', 'new-image-data');
      await f.write('results/metrics.json', `{"accuracy": ${accuracy}}`);
      return { exitCode: 0, stdout: 'Success', stderr: '', durationMs: 100 };
    };
  });
}

async function recordBaseline(f: PropagationFixture): Promise<void> {
  const train = f.graph.graph().producers[0]!;
  const outputsHash: Record<string, string> = {};
  for (const a of train.artifacts) outputsHash[a.id] = await f.fingerprints.outputHash(a);
  const fingerprint: Fingerprint = {
    producerId: 'train',
    inputsHash: await f.fingerprints.inputsHash(train),
    fingerprintVersion: 2,
    outputsHash,
    producedAtCommit: 'old123',
    producedAtIso: '2026-06-01T00:00:00Z',
    producedDirty: false,
  };
  await f.graph.updateFingerprint('train', fingerprint);
}

describe('PropagationServiceTest (ported, MAN-16)', () => {
  it('testPropagationUpdatesValueBinding', async () => {
    const f = trainFixture();
    await f.graph.rebuild();
    await recordBaseline(f);

    const result = await f.propagation.regenerateProducer('train', NO_OPERATION);
    expect(result.executed.exitCode).toBe(0);
    expect(result.updatedArtifacts).toHaveLength(2);

    const values = await f.read('acadus-values.tex');
    expect(values).toContain('93.85');
    expect(values).not.toContain('92.40');
    expect(values).toContain('acadus@acc');
    // The manuscript itself stays untouched.
    expect(await f.read('paper/main.tex')).toContain('\\acadusvalue{acc}');
  });

  it('testPropagationRecordsFingerprint', async () => {
    const f = trainFixture();
    await f.graph.rebuild();
    await f.propagation.regenerateProducer('train', NO_OPERATION);
    const fp = f.graph.graph().fingerprints['train']!;
    expect(fp.producedAtCommit).toBe('abc1234');
    expect(fp.producedAtIso).toBe(new Date(f.platform.clock.now()).toISOString());
    expect(fp.inputsHash).toMatch(/^sha256:/);
    expect(Object.keys(fp.outputsHash)).toHaveLength(2);
    expect(fp.producedDirty).toBe(false);
    expect(fp.fingerprintVersion).toBe(2);
  });

  it('records the dirty flag and a missing commit from the repository state', async () => {
    const f = trainFixture();
    f.vcs.commit = null;
    f.vcs.dirty = true;
    await f.propagation.regenerateProducer('train', NO_OPERATION);
    expect(f.graph.graph().fingerprints['train']).toMatchObject({
      producedAtCommit: null,
      producedDirty: true,
    });
  });

  it('testPropagationProducesRewrite: the macro is untouched, so a value-only rewrite proposes nothing', async () => {
    const f = trainFixture();
    await f.graph.rebuild();
    await recordBaseline(f);
    const result = await f.propagation.regenerateProducer('train', NO_OPERATION);
    // The fake backend returns the paragraph unchanged (the no-op backend of the Kotlin test).
    expect(result.proposedRewrites).toEqual([]);
  });

  it('testPropagationUpdatesArtifactHashes', async () => {
    const f = trainFixture();
    await f.graph.rebuild();
    const result = await f.propagation.regenerateProducer('train', NO_OPERATION);
    expect(result.updatedArtifacts.find((u) => u.artifactId === 'fig_loss')).toMatchObject({
      changed: true,
      oldHash: null,
    });
    expect(result.updatedArtifacts.find((u) => u.artifactId === 'acc')?.changed).toBe(true);
  });

  it('a second run with identical outputs reports no change and records the same hashes', async () => {
    const f = propagationFixture(FILES, [MANIFEST_PRODUCER]);
    await f.graph.rebuild();
    await f.propagation.regenerateProducer('train', NO_OPERATION);
    const second = await f.propagation.regenerateProducer('train', NO_OPERATION);
    expect(second.updatedArtifacts.every((u) => !u.changed)).toBe(true);
    expect(second.updatedArtifacts.every((u) => u.oldHash === u.newHash)).toBe(true);
  });

  it('testFailedExecutionDoesNotModifyManuscript', async () => {
    const f = propagationFixture(FILES, [MANIFEST_PRODUCER], (fx) => {
      fx.execution.handler = () => ({
        exitCode: 1,
        stdout: '',
        stderr: 'Script error',
        durationMs: 100,
      });
    });
    await f.graph.rebuild();
    const before = await f.read('paper/main.tex');
    const result = await f.propagation.regenerateProducer('train', NO_OPERATION);
    expect(result.executed.exitCode).toBe(1);
    expect(result.updatedArtifacts).toEqual([]);
    expect(result.proposedRewrites).toEqual([]);
    expect(await f.read('paper/main.tex')).toBe(before);
    expect(await f.platform.fs.stat(f.abs('acadus-values.tex'))).toBeUndefined();
    expect(f.graph.graph().fingerprints['train']).toBeUndefined();
    expect(f.graph.fingerprintWrites).toEqual([]);
    expect(f.platform.events.names).not.toContain('propagationCompleted');
  });

  it('a failed run leaves an existing values file byte for byte', async () => {
    const f = propagationFixture(
      { ...FILES, 'acadus-values.tex': 'previous content' },
      [MANIFEST_PRODUCER],
      (fx) => {
        fx.execution.handler = () => ({ exitCode: 3, stdout: '', stderr: 'x', durationMs: 1 });
      },
    );
    await f.propagation.regenerateProducer('train', NO_OPERATION);
    expect(await f.read('acadus-values.tex')).toBe('previous content');
  });

  it('a timed out or cancelled run counts as a failure', async () => {
    for (const flags of [{ timedOut: true }, { cancelled: true }]) {
      const f = propagationFixture(FILES, [MANIFEST_PRODUCER], (fx) => {
        fx.execution.handler = () => ({
          exitCode: 0,
          stdout: '',
          stderr: '',
          durationMs: 1,
          ...flags,
        });
      });
      const result = await f.propagation.regenerateProducer('train', NO_OPERATION);
      expect(result.updatedArtifacts).toEqual([]);
      expect(f.graph.fingerprintWrites).toEqual([]);
    }
  });

  it('an unknown producer id is a failed result with the Kotlin message', async () => {
    const f = trainFixture();
    const result = await f.propagation.regenerateProducer('nope', NO_OPERATION);
    expect(result).toMatchObject({
      producerId: 'nope',
      executed: { exitCode: 1, stderr: 'Unknown producer: nope' },
    });
    expect(f.execution.ran).toEqual([]);
    const only = await f.propagation.propagateOnly('nope', NO_OPERATION);
    expect(only.executed.stderr).toBe('Unknown producer: nope');
  });
});

describe('regenerateProducer steps (MAN-16)', () => {
  it('runs the producer, then writes the values file, the fingerprint, rebuilds, recomputes, announces', async () => {
    const f = trainFixture();
    await f.graph.rebuild();
    const order: string[] = [];
    f.execution.handler = async () => {
      order.push('run');
      await f.write('results/metrics.json', '{"accuracy": 0.5}');
      return { exitCode: 0, stdout: '', stderr: '', durationMs: 1 };
    };
    const original = f.graph.updateFingerprint.bind(f.graph);
    f.graph.updateFingerprint = async (id, fp) => {
      order.push(
        `fingerprint:${(await f.platform.fs.stat(f.abs('acadus-values.tex'))) ? 'values-written' : 'no-values'}`,
      );
      await original(id, fp);
    };
    f.platform.events.on('propagationCompleted', () => order.push('completed'));
    const rebuildsBefore = f.graph.rebuilds;
    await f.propagation.regenerateProducer('train', NO_OPERATION);
    expect(order).toEqual(['run', 'fingerprint:values-written', 'completed']);
    expect(f.graph.rebuilds).toBe(rebuildsBefore + 1);
    expect(f.staleness.recomputes).toBe(1);
    expect(f.fingerprints.cacheInvalidations).toBe(1);
  });

  it('reports the run in the progress text', async () => {
    const f = trainFixture();
    const messages: (string | undefined)[] = [];
    await f.propagation.regenerateProducer(
      'train',
      operation({ progress: { report: (s) => messages.push(s.message) } }),
    );
    expect(messages).toEqual(['Running scripts/train.py...']);
  });

  it('goes through runScript without options and through runProducer with a target, params or seed', async () => {
    const f = trainFixture();
    await f.propagation.regenerateProducer('train', NO_OPERATION);
    expect(f.execution.scriptRuns).toEqual(['train']);
    expect(f.execution.requests).toEqual([]);
    await f.propagation.regenerateProducer('train', NO_OPERATION, {
      target: 'gpu',
      params: { lr: '0.1' },
      seed: 7,
    });
    expect(f.execution.requests).toHaveLength(1);
    expect(f.execution.requests[0]).toMatchObject({
      target: 'gpu',
      params: { lr: '0.1' },
      seed: 7,
    });
    await f.propagation.regenerateProducer('train', NO_OPERATION, { seed: 0 });
    expect(f.execution.requests).toHaveLength(2);
    await f.propagation.regenerateProducer('train', NO_OPERATION, {
      target: null,
      params: {},
      seed: null,
    });
    expect(f.execution.scriptRuns).toHaveLength(2);
  });

  it('writes no values file for a project without LaTeX bindings, and only for figures', async () => {
    const noTex = propagationFixture({ ...FILES, 'paper/main.tex': undefined as never }, [
      MANIFEST_PRODUCER,
    ]);
    await noTex.platform.fs.remove(noTex.abs('paper'), { recursive: true });
    await noTex.propagation.regenerateProducer('train', NO_OPERATION);
    expect(await noTex.platform.fs.stat(noTex.abs('acadus-values.tex'))).toBeUndefined();

    const figuresOnly = propagationFixture(
      {
        'figures/loss.png': 'x',
        'paper/main.tex': '% acadus:figure id=fig_loss\n\\includegraphics{figures/loss.png}',
      },
      [producer('train', 'scripts/train.py', [figureArtifact('fig_loss', 'figures/loss.png')])],
    );
    await figuresOnly.propagation.regenerateProducer('train', NO_OPERATION);
    expect(
      await figuresOnly.platform.fs.stat(figuresOnly.abs('acadus-values.tex')),
    ).toBeUndefined();
  });

  it('a value that cannot be extracted is left out of the values file', async () => {
    const f = propagationFixture({ ...FILES, 'results/metrics.json': 'not json' }, [
      MANIFEST_PRODUCER,
    ]);
    await f.propagation.regenerateProducer('train', NO_OPERATION);
    expect(await f.platform.fs.stat(f.abs('acadus-values.tex'))).toBeUndefined();
    expect(f.graph.graph().fingerprints['train']).toBeDefined();
  });

  it('writes the values file to the configured path and creates its folders', async () => {
    const f = trainFixture();
    await f.graph.rebuild();
    await f.platform.settings.update(
      'acadus.latex.generatedValuesPath',
      'paper/gen/v.tex',
      'workspace',
    );
    await f.propagation.regenerateProducer('train', NO_OPERATION);
    expect(await f.read('paper/gen/v.tex')).toContain('acadus@acc');
    expect(await f.platform.fs.stat(f.abs('acadus-values.tex'))).toBeUndefined();
  });

  it('starts the PDF sync check after a propagation that touched .tex bindings, and a failure there never fails it', async () => {
    const f = trainFixture();
    await f.platform.settings.update('acadus.latex.pdfSync', 'notify', 'workspace');
    f.platform.prompts.willNotify(undefined);
    await f.propagation.regenerateProducer('train', NO_OPERATION);
    await f.propagation.settledPdfSync();
    expect(f.platform.prompts.callsOf('notify')).toHaveLength(1);

    const broken = trainFixture();
    // No scripted answer: the notification rejects inside the check, which is swallowed.
    const result = await broken.propagation.regenerateProducer('train', NO_OPERATION);
    await broken.propagation.settledPdfSync();
    expect(result.executed.exitCode).toBe(0);
  });

  it('does not start the PDF sync check without LaTeX bindings', async () => {
    const f = propagationFixture({ 'results/metrics.json': '{"accuracy": 1}' }, [
      producer('train', 's.py', [valueArtifact('acc', 'results/metrics.json', '$.accuracy')]),
    ]);
    f.platform.prompts.lenient();
    await f.propagation.regenerateProducer('train', NO_OPERATION);
    await f.propagation.settledPdfSync();
    expect(f.platform.prompts.calls).toEqual([]);
  });
});

describe('propagateOnly (RUN-42)', () => {
  it('runs nothing, writes values and fingerprint, proposes no rewrite, and announces', async () => {
    const f = trainFixture();
    await f.graph.rebuild();
    await recordBaseline(f);
    await f.write('results/metrics.json', '{"accuracy": 0.9385}');
    const result = await f.propagation.propagateOnly('train', NO_OPERATION);
    expect(f.execution.ran).toEqual([]);
    expect(f.platform.process.calls).toEqual([]);
    expect(result).toMatchObject({
      producerId: 'train',
      executed: { exitCode: 0, stdout: '', stderr: '', durationMs: 0 },
      proposedRewrites: [],
      rewriteAttempts: 0,
    });
    expect(result.updatedArtifacts.find((u) => u.artifactId === 'acc')?.changed).toBe(true);
    expect(await f.read('acadus-values.tex')).toContain('93.85');
    expect(f.platform.events.names).toContain('propagationCompleted');
    expect(f.rewrite.requests).toEqual([]);
    expect(f.graph.graph().fingerprints['train']!.outputsHash['acc']).toBe(
      await f.fingerprints.outputHash(MANIFEST_PRODUCER.artifacts[1]!),
    );
  });

  it('clears the OUTPUT_DRIFTED state of a hand-copied output', async () => {
    const f = trainFixture();
    await f.graph.rebuild();
    await recordBaseline(f);
    await f.write('figures/loss.png', 'copied from the cluster');
    expect((await f.staleness.allStale()).map((s) => s.reason)).toEqual(['OUTPUT_DRIFTED']);
    await f.propagation.propagateOnly('train', NO_OPERATION);
    expect(await f.staleness.allStale()).toEqual([]);
  });

  it('progress text', async () => {
    const f = trainFixture();
    const messages: (string | undefined)[] = [];
    await f.propagation.propagateOnly(
      'train',
      operation({ progress: { report: (s) => messages.push(s.message) } }),
    );
    expect(messages).toEqual(['Propagating from current outputs for scripts/train.py...']);
  });
});

describe('ensureValuesFileWritten (MAN-11)', () => {
  it('writes the file from outputs that already exist, without running a producer', async () => {
    const f = propagationFixture(FILES, [MANIFEST_PRODUCER]);
    await f.graph.rebuild();
    await f.propagation.ensureValuesFileWritten();
    expect(await f.read('acadus-values.tex')).toContain('\\csname acadus@acc\\endcsname{92.40\\%}');
    expect(f.execution.ran).toEqual([]);
  });

  it('does nothing when the file exists, when there are no LaTeX bindings, or when no value can be extracted', async () => {
    const exists = propagationFixture({ ...FILES, 'acadus-values.tex': 'mine' }, [
      MANIFEST_PRODUCER,
    ]);
    await exists.graph.rebuild();
    await exists.propagation.ensureValuesFileWritten();
    expect(await exists.read('acadus-values.tex')).toBe('mine');

    const noBindings = propagationFixture({ 'results/metrics.json': '{"accuracy": 1}' }, [
      MANIFEST_PRODUCER,
    ]);
    await noBindings.graph.rebuild();
    await noBindings.propagation.ensureValuesFileWritten();
    expect(await noBindings.platform.fs.stat(noBindings.abs('acadus-values.tex'))).toBeUndefined();

    const noValues = propagationFixture({ ...FILES, 'results/metrics.json': '{}' }, [
      MANIFEST_PRODUCER,
    ]);
    await noValues.graph.rebuild();
    await noValues.propagation.ensureValuesFileWritten();
    expect(await noValues.platform.fs.stat(noValues.abs('acadus-values.tex'))).toBeUndefined();
  });
});

describe('regenerateAllStale (RUN-41)', () => {
  /** prep -> train (train reads prep's output), plus an unrelated plot. All never produced. */
  const chain = [
    producer('prep', 'scripts/prep.py', [valueArtifact('prep_n', 'out/prep.json', '$.n')]),
    producer(
      'train',
      'scripts/train.py',
      [valueArtifact('train_acc', 'out/train.json', '$.acc')],
      ['out/prep.json'],
    ),
    producer('plot', 'scripts/plot.py', [figureArtifact('plot_fig', 'out/plot.png')]),
  ];
  const chainFiles = {
    'scripts/prep.py': "print('prep')",
    'scripts/train.py': "print('train')",
    'scripts/plot.py': "print('plot')",
  };

  it('testRegenerateAllStaleDoesNotRunDownstreamOfAFailure', async () => {
    const f = propagationFixture(chainFiles, chain, (fx) => {
      fx.execution.handler = (p) =>
        p.id === 'prep'
          ? { exitCode: 1, stdout: '', stderr: 'boom', durationMs: 10 }
          : { exitCode: 0, stdout: '', stderr: '', durationMs: 10 };
    });
    const results = await f.propagation.regenerateAllStale(NO_OPERATION);
    expect(f.execution.ran).toEqual(['prep', 'plot']);
    const train = results.find((r) => r.producerId === 'train')!;
    expect(train.executed.exitCode).toBe(1);
    expect(train.notRunReason).toContain("'prep'");
    expect(train.notRunReason).toBe("Not run because upstream producer 'prep' did not finish.");
    expect(results.map((r) => r.producerId)).toEqual(['prep', 'plot', 'train']);
  });

  it('runs a chain in dependency order and records every producer', async () => {
    const f = propagationFixture(chainFiles, chain, (fx) => {
      fx.execution.handler = async (p) => {
        await fx.write(p.artifacts[0]!.path, p.id === 'plot' ? 'png' : `{"n": 1, "acc": 2}`);
        return { exitCode: 0, stdout: '', stderr: '', durationMs: 1 };
      };
    });
    await f.propagation.regenerateAllStale(NO_OPERATION);
    expect([...f.execution.ran].sort()).toEqual(['plot', 'prep', 'train']);
    expect(f.execution.ran.indexOf('prep')).toBeLessThan(f.execution.ran.indexOf('train'));
    expect(await f.staleness.allStale()).toEqual([]);
  });

  it('a downstream failure blocks its own dependents transitively', async () => {
    const longer = [
      ...chain,
      producer(
        'report',
        'scripts/report.py',
        [figureArtifact('rep', 'out/report.png')],
        ['out/train.json'],
      ),
    ];
    const f = propagationFixture({ ...chainFiles, 'scripts/report.py': 'x' }, longer, (fx) => {
      fx.execution.handler = (p) =>
        p.id === 'prep'
          ? { exitCode: 1, stdout: '', stderr: 'boom', durationMs: 1 }
          : { exitCode: 0, stdout: '', stderr: '', durationMs: 1 };
    });
    const results = await f.propagation.regenerateAllStale(NO_OPERATION);
    expect(f.execution.ran).toEqual(['prep', 'plot']);
    expect(results.find((r) => r.producerId === 'report')!.notRunReason).toContain(
      "upstream producer 'prep'",
    );
  });

  it('skips a downstream producer whose inputs are byte identical after the upstream run (live check)', async () => {
    const files = {
      ...chainFiles,
      'out/prep.json': '{"n": 1}',
      'out/train.json': '{"acc": 2}',
      'out/plot.png': 'png',
    };
    const f = propagationFixture(files, chain, (fx) => {
      fx.execution.handler = () => ({ exitCode: 0, stdout: '', stderr: '', durationMs: 1 });
    });
    await f.graph.rebuild();
    // Record fresh fingerprints for all three, then change only prep's script: prep is stale at the start,
    // train becomes a downstream candidate, but prep's output stays identical, so train is not run.
    for (const p of chain) {
      const outputsHash: Record<string, string> = {};
      for (const a of p.artifacts) outputsHash[a.id] = await f.fingerprints.outputHash(a);
      await f.graph.updateFingerprint(p.id, {
        producerId: p.id,
        inputsHash: await f.fingerprints.inputsHash(p),
        fingerprintVersion: 2,
        outputsHash,
        producedAtCommit: 'c',
        producedAtIso: 'i',
        producedDirty: false,
      });
    }
    // The fake inputs hash covers declared inputs only; make prep stale by dropping its recorded hash.
    const prepFp = f.graph.graph().fingerprints['prep']!;
    await f.graph.updateFingerprint('prep', { ...prepFp, inputsHash: 'sha256:stale' });
    await f.propagation.regenerateAllStale(NO_OPERATION);
    expect(f.execution.ran).toEqual(['prep']);
  });

  it('testRegenerateAllStaleStopsWhenCancelled', async () => {
    const source = new CancellationTokenSource();
    const f = propagationFixture(chainFiles, chain, (fx) => {
      fx.execution.handler = () => {
        source.cancel();
        return { exitCode: -1, stdout: '', stderr: '', durationMs: 10, cancelled: true };
      };
    });
    const results = await f.propagation.regenerateAllStale(operation({ token: source.token }));
    expect(f.execution.ran).toHaveLength(1);
    expect(results).toHaveLength(1);
    expect(results[0]!.executed.cancelled).toBe(true);
  });

  it('stops before the first producer when already cancelled', async () => {
    const source = new CancellationTokenSource();
    source.cancel();
    const f = propagationFixture(chainFiles, chain);
    expect(await f.propagation.regenerateAllStale(operation({ token: source.token }))).toEqual([]);
    expect(f.execution.ran).toEqual([]);
  });

  it('passes the target to every producer, and runs nothing when nothing is stale', async () => {
    const f = propagationFixture(chainFiles, chain);
    await f.propagation.regenerateAllStale(NO_OPERATION, { target: 'gpu' });
    expect(f.execution.requests.map((r) => r.target)).toEqual(['gpu', 'gpu', 'gpu']);

    const none = propagationFixture({}, []);
    expect(await none.propagation.regenerateAllStale(NO_OPERATION)).toEqual([]);
  });
});
