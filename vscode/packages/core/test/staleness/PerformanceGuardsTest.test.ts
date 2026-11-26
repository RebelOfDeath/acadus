import { describe, expect, it } from 'vitest';
import { AcadusProjectDetector } from '../../src/manifest';
import { isIgnoredChange, processChanges } from '../../src/graph';
import { provenanceProject } from '../support/projects';

/** Ported from `PerformanceGuardsTest.kt`: the cases that belong to the graph, staleness and the project gate. */

const manifest = (inputs: string): string =>
  `
version: 1
producers:
  - id: train
    script: scripts/train.py
    inputs: ${inputs}
    artifacts:
      - id: fig
        kind: figure
        path: figures/fig.png
`.trimStart();

describe('PerformanceGuardsTest', () => {
  it('testInputsHashesInsideAPassEqualTheHashesOutsideIt', async () => {
    const project = provenanceProject({
      '.acadus/manifest.yaml': manifest('["data/*.csv", scripts/train.py]'),
      'scripts/train.py': 'print(1)',
      'data/a.csv': 'x\n1',
      'data/b.csv': 'x\n2',
      '.venv/lib/m.py': 'x=1',
    });
    await project.graph.rebuild();
    const producer = project.graph.graph().producers[0]!;
    const fp = project.fingerprints;

    const v1 = await fp.inputsHashV1(producer);
    const v2 = await fp.inputsHash(producer);
    const legacy = await fp.legacyInputsHashes(producer);
    const inPass = await fp.inPass(async () => [
      await fp.inputsHashV1(producer),
      await fp.inputsHash(producer),
      await fp.legacyInputsHashes(producer),
    ]);
    expect(inPass).toEqual([v1, v2, legacy]);
  });

  it('testAPassSeesAFileAddedAfterThePreviousPass', async () => {
    const project = provenanceProject({
      '.acadus/manifest.yaml': manifest('["data/*.csv"]'),
      'data/a.csv': 'x\n1',
    });
    await project.graph.rebuild();
    const producer = project.graph.graph().producers[0]!;
    const fp = project.fingerprints;
    const before = await fp.inPass(() => fp.inputsHashV1(producer));
    project.platform.fs.setFile('/project/data/b.csv', 'x\n2');
    expect(await fp.inPass(() => fp.inputsHashV1(producer))).not.toBe(before);
  });

  it('testAChangedOutputAffectsItsProducer', async () => {
    const project = provenanceProject({ '.acadus/manifest.yaml': manifest('[scripts/train.py]') });
    await project.graph.rebuild();
    expect(project.graph.affectedBy('figures/fig.png')).toEqual(new Set(['train']));
    expect(project.graph.affectedBy('scripts/train.py')).toEqual(new Set(['train']));
    expect(project.graph.affectedBy('notes/todo.md')).toEqual(new Set());
  });

  it('testOnlyAManifestMakesAProjectOneToTrack', async () => {
    const project = provenanceProject({ '.acadus/graph.json': '{}' });
    const { fs } = project.platform;
    expect(await AcadusProjectDetector.hasManifest(fs, '/project')).toBe(false);
    expect(await AcadusProjectDetector.isEnabled(fs, '/project')).toBe(true);
    fs.setFile('/project/.acadus/manifest.yaml', manifest('[]'));
    expect(await AcadusProjectDetector.hasManifest(fs, '/project')).toBe(true);
  });
});

describe('AcadusProjectDetector (PRV-39, XC-48)', () => {
  it('is not enabled without .acadus and does not count a folder named manifest.yaml', async () => {
    const project = provenanceProject({ 'notes.txt': 'x' });
    const { fs } = project.platform;
    expect(await AcadusProjectDetector.isEnabled(fs, '/project')).toBe(false);
    expect(await AcadusProjectDetector.hasManifest(fs, '/project')).toBe(false);
    await fs.mkdir('/project/.acadus/manifest.yaml');
    expect(await AcadusProjectDetector.hasManifest(fs, '/project')).toBe(false);
  });

  it('answers for a path with spaces and non-ASCII characters', async () => {
    const root = '/pro jekt/größe 项目';
    const project = provenanceProject({ '.acadus/manifest.yaml': manifest('[]') }, { root });
    expect(await AcadusProjectDetector.hasManifest(project.platform.fs, root)).toBe(true);
  });
});

describe('change processing (XC-71)', () => {
  const files = {
    '.acadus/manifest.yaml': manifest('["data/**/*.csv", scripts/train.py]'),
    'scripts/train.py': 'print(1)',
    'data/x/a.csv': 'x\n1',
    'figures/fig.png': 'png',
    'paper/main.tex': '\\documentclass{article}',
  };

  async function ready() {
    const project = provenanceProject(files);
    await project.graph.rebuild();
    project.platform.events.clear();
    return project;
  }

  it('an input glob match recomputes staleness and rebuilds nothing', async () => {
    const project = await ready();
    const outcome = await processChanges(project.workspace, ['data/x/b.csv']);
    expect(outcome).toMatchObject({
      graphRebuilt: false,
      pdfInputChanged: false,
      stalenessRecomputed: true,
    });
    expect(outcome.statuses.map((s) => s.artifactId)).toEqual(['fig']);
    expect(project.platform.events.names).toEqual(['stalenessUpdated']);
  });

  it('an artifact path that was deleted recomputes staleness', async () => {
    const project = await ready();
    const outcome = await processChanges(project.workspace, ['figures/fig.png']);
    expect(outcome.stalenessRecomputed).toBe(true);
  });

  it('a .tex change rebuilds the graph and tells the PDF an input changed', async () => {
    const project = await ready();
    const outcome = await processChanges(project.workspace, ['paper/main.tex']);
    expect(outcome).toMatchObject({
      graphRebuilt: true,
      pdfInputChanged: true,
      stalenessRecomputed: false,
    });
    expect(project.platform.events.names).toEqual(['graphRebuilt']);
  });

  it('a .sty change tells the PDF and rebuilds nothing', async () => {
    const project = await ready();
    const outcome = await processChanges(project.workspace, ['paper/acadus.sty']);
    expect(outcome).toMatchObject({ graphRebuilt: false, pdfInputChanged: true });
    expect(project.platform.events.names).toEqual([]);
  });

  it('the manifest and acadus.conf rebuild the graph', async () => {
    const project = await ready();
    expect((await processChanges(project.workspace, ['.acadus/manifest.yaml'])).graphRebuilt).toBe(
      true,
    );
    expect((await processChanges(project.workspace, ['.acadus/acadus.conf'])).graphRebuilt).toBe(
      true,
    );
  });

  it('writes under .acadus other than the manifest and acadus.conf do nothing', async () => {
    const project = await ready();
    for (const path of [
      '.acadus/plans/x.md',
      '.acadus/experiments/e.state.json',
      '.acadus/runs/r.json',
      '.acadus/graph.json',
      '.acadus/latex-state.json',
      '.acadus/exports/e.json',
      '.acadus/agent-jobs/j.json',
    ]) {
      expect(await processChanges(project.workspace, [path]), path).toEqual({
        graphRebuilt: false,
        pdfInputChanged: false,
        stalenessRecomputed: false,
        statuses: [],
      });
    }
    expect(project.platform.events.names).toEqual([]);
  });

  it('a file no producer reads and .bib changes do nothing', async () => {
    const project = await ready();
    for (const path of ['notes/todo.md', 'paper/refs.bib']) {
      expect(await processChanges(project.workspace, [path]), path).toMatchObject({
        graphRebuilt: false,
        pdfInputChanged: false,
        stalenessRecomputed: false,
      });
    }
  });

  it('knows the ignored paths', () => {
    expect(isIgnoredChange('.acadus/runs/a.json')).toBe(true);
    expect(isIgnoredChange('.acadus/manifest.yaml')).toBe(false);
    expect(isIgnoredChange('scripts/train.py')).toBe(false);
  });

  it('handles many unrelated paths without recomputing anything', async () => {
    const project = await ready();
    const paths = Array.from({ length: 20_000 }, (_, i) => `src/module${i}/file${i}.ts`);
    const start = performance.now();
    const outcome = await processChanges(project.workspace, paths);
    expect(outcome.stalenessRecomputed).toBe(false);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
