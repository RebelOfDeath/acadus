import { describe, expect, it } from 'vitest';
import { NO_OPERATION } from '../../src/contracts';
import { ClaimGroundingServiceKey } from '../../src/grounding';
import { LaTeXCompilationServiceKey } from '../../src/latex';
import { LATEXMK_VERSION, PDF_WRITTEN } from '../latex/compileHelpers';
import { figureArtifact, producer, propagationFixture, valueArtifact } from './fakes';

const TRAIN = producer(
  'train',
  'scripts/train.py',
  [
    figureArtifact('fig_loss', 'figures/loss.pdf'),
    valueArtifact('acc', 'results/metrics.json', '$.accuracy', '.2%'),
  ],
  ['data/raw.csv', 'scripts/train.py'],
);

const MAIN = [
  '\\documentclass{article}',
  '\\usepackage{graphicx}',
  '\\usepackage{acadus}',
  '\\begin{document}',
  '\\begin{figure}',
  '% acadus:figure id=fig_loss',
  '\\includegraphics{figures/loss.pdf}',
  '\\caption{Training loss}',
  '\\end{figure}',
  '',
  'The model reached an accuracy of \\acadusvalue{acc} on the held-out set.',
  '\\end{document}',
].join('\n');

const FILES = {
  'scripts/train.py': 'SEED = 0\nEPOCHS = 20\nLR = 0.05\n',
  'data/raw.csv': 'x,y\n1,2\n2,4',
  'figures/loss.pdf': 'fake-pdf-initial',
  'results/metrics.json': '{"accuracy": 0.924}',
  'paper/main.tex': MAIN,
};

describe('LaTeXAcceptanceTest (ported, MAN-09, MAN-15, MAN-16)', () => {
  it('testLaTeXGoldenPath', async () => {
    let run = 0;
    const f = propagationFixture(FILES, [TRAIN], (fx) => {
      fx.execution.handler = async () => {
        run++;
        await fx.write('figures/loss.pdf', run === 1 ? 'fake-pdf-lr005' : 'fake-pdf-lr008');
        await fx.write('results/metrics.json', `{"accuracy": ${run === 1 ? '0.924' : '0.9385'}}`);
        return { exitCode: 0, stdout: 'Training complete', stderr: '', durationMs: 1000 };
      };
      // The accuracy changes across the two regenerates, which triggers a rewrite proposal.
      fx.rewrite.handler = (r) => r.sentence.replace(r.oldValue, r.newValue);
      fx.vcs.commit = 'latex123';
    });

    // Steps 1 and 2: the graph.
    await f.graph.rebuild();
    const graph = f.graph.graph();
    expect(graph.producers.map((p) => p.id)).toEqual(['train']);
    expect(graph.producers[0]!.artifacts).toHaveLength(2);
    const figures = graph.bindings.filter((b) => b.kind === 'figure');
    const values = graph.bindings.filter((b) => b.kind === 'value');
    expect(figures[0]!.manuscriptPath.endsWith('.tex')).toBe(true);
    expect(values[0]!.manuscriptPath.endsWith('.tex')).toBe(true);

    // Initially never produced.
    const initial = await f.staleness.allStale();
    expect(initial).toHaveLength(2);
    expect(initial.every((s) => s.reason === 'NEVER_PRODUCED')).toBe(true);

    // Step 3: the first production writes the values file.
    const first = await f.propagation.regenerateProducer('train', NO_OPERATION);
    expect(first.executed.exitCode).toBe(0);
    const values1 = await f.read('acadus-values.tex');
    expect(values1).toContain('acadus@acc');
    expect(values1).toContain('92.40');
    expect(await f.staleness.allStale()).toHaveLength(0);

    // Step 4: edit the script.
    await f.write('scripts/train.py', 'SEED = 0\nEPOCHS = 20\nLR = 0.08\n');
    const stale = await f.staleness.recomputeAfterChange();
    expect(stale).toHaveLength(2);
    expect(stale.every((s) => s.reason === 'INPUT_CHANGED')).toBe(true);

    // Step 5: regenerate.
    const second = await f.propagation.regenerateProducer('train', NO_OPERATION);
    expect(second.executed.exitCode).toBe(0);
    expect(second.updatedArtifacts).toHaveLength(2);
    expect(second.updatedArtifacts.find((u) => u.artifactId === 'fig_loss')!.changed).toBe(true);
    const values2 = await f.read('acadus-values.tex');
    expect(values2).toContain('93.85');
    expect(values2).not.toContain('92.40');

    // Step 6: the manuscript is not modified.
    const mainTex = await f.read('paper/main.tex');
    expect(mainTex).toContain('\\acadusvalue{acc}');
    expect(mainTex).not.toContain('93.85');
    expect(mainTex).toBe(MAIN);

    // Step 7: provenance recorded.
    const fp = f.graph.graph().fingerprints['train']!;
    expect(fp.producedAtCommit).toBe('latex123');
    expect(fp.inputsHash.startsWith('sha256:')).toBe(true);

    // Step 8: claim grounding.
    await f.graph.rebuild();
    expect(await f.workspace.get(ClaimGroundingServiceKey).verifyValues()).toEqual([]);
  });

  it('testGraphQueriesWork', async () => {
    const f = propagationFixture(FILES, [TRAIN]);
    await f.graph.rebuild();
    expect(f.graph.producerForArtifact('fig_loss')).toBeDefined();
    expect(f.graph.producerForArtifact('acc')).toBeDefined();
    expect(f.graph.producerForArtifact('nonexistent')).toBeUndefined();
    expect(f.graph.artifactDecl('fig_loss')!.kind).toBe('figure');
    expect(f.graph.artifactDecl('acc')!.kind).toBe('value');
    expect(f.graph.dependentsOf('scripts/train.py')).toEqual(new Set(['train']));
    expect(f.graph.dependentsOf('unrelated.txt').size).toBe(0);
    expect(f.graph.bindingsForArtifact('fig_loss')).toHaveLength(1);
    expect(f.graph.bindingsForArtifact('acc')).toHaveLength(1);
  });

  it('testLaTeXManuscriptNotModified, and a failed run leaves the values file byte for byte (MAN-15)', async () => {
    const f = propagationFixture({ ...FILES, 'acadus-values.tex': 'previous' }, [TRAIN], (fx) => {
      fx.execution.handler = () => ({ exitCode: 1, stdout: '', stderr: 'boom', durationMs: 1 });
    });
    await f.graph.rebuild();
    await f.propagation.regenerateProducer('train', NO_OPERATION);
    expect(await f.read('paper/main.tex')).toBe(MAIN);
    expect(await f.read('acadus-values.tex')).toBe('previous');
  });
});

describe('VectorFigureTest propagation (ported)', () => {
  it('testVectorFigurePropagation', async () => {
    const f = propagationFixture(
      {
        'scripts/train.py': 'v1',
        'figures/loss.pdf': '%PDF-1.4 old',
        'paper/main.tex': '% acadus:figure id=fig_loss\n\\includegraphics{figures/loss.pdf}',
      },
      [
        producer(
          'train',
          'scripts/train.py',
          [figureArtifact('fig_loss', 'figures/loss.pdf')],
          ['scripts/train.py'],
        ),
      ],
      (fx) => {
        fx.vcs.commit = 'def456';
        fx.execution.handler = async () => {
          await fx.write('figures/loss.pdf', '%PDF-1.4 new regenerated');
          return { exitCode: 0, stdout: '', stderr: '', durationMs: 50 };
        };
      },
    );
    await f.graph.rebuild();
    const result = await f.propagation.regenerateProducer('train', NO_OPERATION);
    expect(result.executed.exitCode).toBe(0);
    expect(result.updatedArtifacts).toHaveLength(1);
    expect(result.updatedArtifacts[0]).toMatchObject({ artifactId: 'fig_loss', changed: true });
    expect(f.graph.graph().fingerprints['train']!.producedAtCommit).toBe('def456');
  });

  it('testVectorFigureStaleness', async () => {
    const f = propagationFixture(
      { 'scripts/train.py': 'v1', 'figures/loss.pdf': '%PDF-1.4 content' },
      [
        producer(
          'train',
          'scripts/train.py',
          [figureArtifact('fig_loss', 'figures/loss.pdf')],
          ['scripts/train.py'],
        ),
      ],
    );
    await f.propagation.regenerateProducer('train', NO_OPERATION);
    expect((await f.staleness.statusFor('fig_loss')).reason).toBe('NONE');
    await f.write('scripts/train.py', 'v2');
    expect((await f.staleness.statusFor('fig_loss')).reason).toBe('INPUT_CHANGED');
  });
});

describe('the compile service finds the propagation service by its port', () => {
  it('writes the missing values file from existing outputs before the engine runs (MAN-11)', async () => {
    const f = propagationFixture(FILES, [TRAIN]);
    await f.graph.rebuild();
    const seen: string[] = [];
    f.platform.process.when(['latexmk', '--version'], { stdout: `${LATEXMK_VERSION}\n` }).when(
      () => true,
      async () => {
        seen.push(await f.platform.fs.readText(f.abs('acadus-values.tex')).catch(() => 'missing'));
        return { stdout: PDF_WRITTEN };
      },
    );
    expect(await f.platform.fs.stat(f.abs('acadus-values.tex'))).toBeUndefined();
    const result = await f.workspace.get(LaTeXCompilationServiceKey).compile(NO_OPERATION);
    expect(result.exitCode).toBe(0);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('\\csname acadus@acc\\endcsname{92.40\\%}');
    expect(f.execution.ran).toEqual([]);
  });

  it('leaves an existing values file alone', async () => {
    const f = propagationFixture({ ...FILES, 'acadus-values.tex': 'mine' }, [TRAIN]);
    await f.graph.rebuild();
    f.platform.process
      .when(['latexmk', '--version'], { stdout: `${LATEXMK_VERSION}\n` })
      .when(() => true, { stdout: PDF_WRITTEN });
    await f.workspace.get(LaTeXCompilationServiceKey).compile(NO_OPERATION);
    expect(await f.read('acadus-values.tex')).toBe('mine');
  });
});
