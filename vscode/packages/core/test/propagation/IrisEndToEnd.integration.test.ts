import { access, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { NO_OPERATION } from '../../src/contracts';
import { ClaimGroundingServiceKey, registerGroundingServices } from '../../src/grounding';
import { LaTeXCompilationServiceKey, LaTeXPdfSyncServiceKey } from '../../src/latex';
import { VcsProvenanceServiceKey } from '../../src/git/VcsProvenanceService';
import { tryApplyRewrite } from '../../src/propagation';
import { useTempProjects } from '../../src/testing/vitest';
import {
  copyIris,
  detectTools,
  IRIS_EXAMPLE,
  pdfText,
  producersFromManifest,
  realWorkspace,
  type RealTools,
} from '../latex/realTools';
import {
  FakeExecution,
  FakeFingerprints,
  FakeGraph,
  FakeRewrite,
  FakeStaleness,
  FakeVcs,
} from './fakes';
import {
  AiRewriteServiceKey,
  ExecutionServiceKey,
  FingerprintServiceKey,
  ProvenanceGraphServiceKey,
  StalenessDetectorKey,
} from '../../src/contracts';
import { PropagationServiceImpl, registerPropagationServices } from '../../src/propagation';

const projects = useTempProjects();
let tools: RealTools;
let exampleExists = false;
beforeAll(async () => {
  tools = await detectTools();
  exampleExists = await access(path.join(IRIS_EXAMPLE, 'paper', 'main.tex')).then(
    () => true,
    () => false,
  );
});

/**
 * The iris example of the plugin, compiled for real, with fakes for the services of the other workstreams:
 * the graph, the fingerprints, the staleness, the run and the model. A changed value goes through
 * propagation, the values file, the PDF currency check and a second compile, and appears in the PDF.
 */
describe('iris example end to end (real latexmk, fake services)', () => {
  it('propagates a changed value into the compiled PDF and proposes a rewrite', async (ctx) => {
    if (!tools.latexmk || !tools.pdftotext || !exampleExists) return ctx.skip();
    const project = await projects.create(undefined, { prefix: 'acadus iris ' });
    await copyIris(project.dir);
    const producers = producersFromManifest(
      await readFile(path.join(project.dir, '.acadus/manifest.yaml'), 'utf8'),
    );
    const { workspace, platform } = realWorkspace(
      project.dir,
      [
        registerGroundingServices,
        registerPropagationServices,
        (registry) => {
          registry.register(FingerprintServiceKey, (ws) => new FakeFingerprints(ws));
          registry.register(ProvenanceGraphServiceKey, (ws) => new FakeGraph(ws, producers));
          registry.register(StalenessDetectorKey, (ws) => new FakeStaleness(ws));
          registry.register(ExecutionServiceKey, () => new FakeExecution());
          registry.register(AiRewriteServiceKey, () => new FakeRewrite());
          registry.register(VcsProvenanceServiceKey, () => new FakeVcs());
        },
      ],
      path.join(project.dir, 'home'),
    );
    await platform.settings.update('acadus.latex.pdfSync', 'off', 'workspace');
    // Off by default: with a model behind the rewrite service it costs a call per paragraph.
    await platform.settings.update('acadus.ai.rewriteOnRegenerate', true, 'user');
    const graph = workspace.get(ProvenanceGraphServiceKey) as FakeGraph;
    const execution = workspace.get(ExecutionServiceKey) as FakeExecution;
    const rewrite = workspace.get(AiRewriteServiceKey) as FakeRewrite;
    const propagation = new PropagationServiceImpl(workspace);
    const sync = workspace.get(LaTeXPdfSyncServiceKey);
    const pdf = path.join(project.dir, 'paper', 'main.pdf');
    const mainTex = path.join(project.dir, 'paper', 'main.tex');
    const metrics = path.join(project.dir, 'results', 'metrics.json');
    const texBefore = await readFile(mainTex, 'utf8');

    await graph.rebuild();
    expect(graph.graph().bindings.filter((b) => b.kind === 'value').length).toBeGreaterThan(10);

    // The first propagation writes the values file from the example's results.
    const first = await propagation.regenerateProducer('train', NO_OPERATION);
    expect(first.executed.exitCode).toBe(0);
    const accOld = (await readFile(path.join(project.dir, 'acadus-values.tex'), 'utf8')).match(
      /acadus@acc\\endcsname\{([^}]*)\}/,
    )?.[1];
    expect(accOld).toBe('84.44\\%');

    // Compile for real: the PDF shows the value, and the compile state is current.
    const firstCompile = await sync.compile();
    expect(firstCompile.busy).toBe(false);
    expect(firstCompile.busy === false && firstCompile.result.exitCode).toBe(0);
    expect(await sync.isPdfCurrent()).toBe(true);
    const textBefore = await pdfText(pdf);
    expect(textBefore).toContain('accuracy of 84.44% (Table 1)');

    // A producer run that changes the accuracy.
    execution.handler = async () => {
      const current = JSON.parse(await readFile(metrics, 'utf8')) as Record<string, number>;
      await writeFile(metrics, JSON.stringify({ ...current, accuracy: 0.5 }, null, 2));
      return { exitCode: 0, stdout: '', stderr: '', durationMs: 1 };
    };
    rewrite.handler = (request) => request.sentence.replace('reaches', 'barely reaches');
    const second = await propagation.regenerateProducer('train', NO_OPERATION);
    expect(second.executed.exitCode).toBe(0);
    expect(second.updatedArtifacts.find((u) => u.artifactId === 'acc')).toMatchObject({
      changed: true,
    });
    expect(await readFile(path.join(project.dir, 'acadus-values.tex'), 'utf8')).toContain(
      'acadus@acc\\endcsname{50.00\\%}',
    );
    // The abstract paragraph, with the accuracy and the other test values, goes to the rewrite once.
    expect(rewrite.requests.length).toBeGreaterThanOrEqual(1);
    expect(rewrite.requests[0]).toMatchObject({
      oldValue: '84.44%',
      newValue: '50.00%',
      isLaTeX: true,
    });
    expect(rewrite.requests[0]!.valueContext).toMatch(
      /- f1: 85\.65% \(unchanged\)|- f1: 0\.8565 \(unchanged\)/,
    );

    // The manuscript is untouched, the PDF is out of date, and a second compile brings it up to date.
    expect(await readFile(mainTex, 'utf8')).toBe(texBefore);
    expect(await sync.isPdfCurrent()).toBe(false);
    const secondCompile = await sync.compile();
    expect(secondCompile.busy === false && secondCompile.result.exitCode).toBe(0);
    expect(await sync.isPdfCurrent()).toBe(true);
    const textAfter = await pdfText(pdf);
    expect(textAfter).toContain('accuracy of 50.00% (Table 1)');
    expect(textAfter).not.toContain('84.44%');

    // Claim grounding agrees after a rebuild.
    await graph.rebuild();
    expect(await workspace.get(ClaimGroundingServiceKey).verifyValues()).toEqual([]);

    // Applying the proposed rewrite changes the prose, keeps the macro, and the manuscript still compiles.
    expect(second.proposedRewrites.length).toBeGreaterThan(0);
    expect(await tryApplyRewrite(workspace, second.proposedRewrites[0]!)).toBeUndefined();
    const edited = await readFile(mainTex, 'utf8');
    expect(edited).toContain('\\acadusvalue{acc}');
    expect(edited).toContain('barely reaches');
    const third = await workspace.get(LaTeXCompilationServiceKey).compile(NO_OPERATION);
    expect(third.exitCode).toBe(0);
  }, 180_000);
});
