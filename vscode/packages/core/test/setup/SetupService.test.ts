import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AcadusExpKey,
  type AcadusExp,
  featureState,
  featureStateText,
  type FeatureState,
  loadSetupCatalogue,
  registerAiServices,
  registerConfigServices,
  registerExpServices,
  registerKbServices,
  registerLatexServices,
  registerOverleafServices,
  registerReferencesServices,
  registerScaffoldServices,
  registerSetupServices,
  SETUP_FACTS,
  SetupServiceKey,
  type SetupFact,
  type ServiceRegistration,
  TOOL_SPECS,
} from '../../src';
import { NodeEnvironment, NodeProcessRunner } from '../../src/node';
import { sourceResources } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';
import { createRealWorkspace, GIT_TEST_ENV } from '../helpers/c7Workspace';

const projects = useTempProjects();

const REGISTRATIONS: readonly ServiceRegistration[] = [
  registerConfigServices,
  registerAiServices,
  registerLatexServices,
  registerReferencesServices,
  registerOverleafServices,
  registerScaffoldServices,
  registerKbServices,
  registerExpServices,
  registerSetupServices,
];

/** A machine where only the programs in `installed` exist. */
class Programs extends NodeProcessRunner {
  constructor(private readonly installed: readonly string[]) {
    super(new NodeEnvironment({ env: GIT_TEST_ENV }));
  }
  override findExecutable(name: string): Promise<string | undefined> {
    const base = path.basename(name);
    return Promise.resolve(this.installed.includes(base) ? `/opt/${base}` : undefined);
  }
}

async function open(
  files: Record<string, string>,
  programs: readonly string[] = [],
  settings: Record<string, string> = {},
) {
  const project = await projects.create(undefined, { files });
  const { workspace, platform } = createRealWorkspace(project.dir, {
    registrations: REGISTRATIONS,
    resources: true,
    platform: { process: new Programs(programs) },
  });
  for (const [key, value] of Object.entries(settings))
    await platform.settings.update(key as 'acadus.ai.backend', value as 'none', 'user');
  return { setup: workspace.get(SetupServiceKey), workspace, dir: project.dir };
}

async function states(...args: Parameters<typeof open>): Promise<Record<string, string>> {
  const { setup } = await open(...args);
  const { features } = await setup.status();
  return Object.fromEntries(features.map((f) => [f.feature.id, featureStateText(f.state)]));
}

describe('the list of features', () => {
  it('is the file of the JetBrains plugin', async () => {
    const root = path.resolve(import.meta.dirname, '../../../../..');
    const kotlin = path.join(root, 'jetbrains/src/main/resources/setup/features.json');
    expect(await sourceResources().readText('setup/features.json')).toBe(
      await readFile(kotlin, 'utf8'),
    );
  });

  it('starts with the six jobs and uses known facts', async () => {
    const catalogue = await loadSetupCatalogue(sourceResources());
    expect(catalogue.features.filter((f) => f.group === 'job').map((f) => f.id)).toEqual([
      'numbers',
      'references',
      'figures',
      'papers',
      'experiments',
      'overleaf',
    ]);
    const ids = catalogue.features.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const feature of catalogue.features) {
      for (const fact of [...feature.needs, ...feature.inUse]) expect(SETUP_FACTS).toContain(fact);
      for (const fact of feature.needs) expect(catalogue.needs[fact], fact).toBeDefined();
    }
  });

  it('names only tools that exist', async () => {
    const catalogue = await loadSetupCatalogue(sourceResources());
    const tools = new Set(TOOL_SPECS.map((spec) => spec.name));
    for (const feature of catalogue.features) {
      for (const [name] of feature.agent.matchAll(/acadus_[a-z_]+/g)) expect(tools).toContain(name);
      const [, cli] = /^acadus tool (\w+)/.exec(feature.cli) ?? [];
      if (cli !== undefined) expect(tools).toContain(`acadus_${cli}`);
    }
  });

  it('is in use, needs the first missing thing, or is ready', async () => {
    const catalogue = await loadSetupCatalogue(sourceResources());
    const feature = catalogue.features.find((f) => f.id === 'references')!;
    const state = (...facts: SetupFact[]): FeatureState =>
      featureState(catalogue, feature, new Set(facts));
    expect(featureStateText(state())).toBe('Needs a .bib file');
    expect(featureStateText(state('bibliography'))).toBe('Needs acadus-kb');
    expect(featureStateText(state('bibliography', 'acadus-kb'))).toBe('Ready');
    const papers = catalogue.features.find((f) => f.id === 'papers')!;
    // A knowledge base that is there counts, also while the program is missing.
    expect(featureState(catalogue, papers, new Set(['knowledge-base']))).toEqual({
      kind: 'in_use',
    });
  });
});

describe('SetupService', () => {
  it('asks nothing of an empty folder', async () => {
    expect(await states({})).toMatchObject({
      numbers: 'Ready',
      references: 'Needs a .bib file',
      figures: 'Ready',
      papers: 'Needs acadus-kb',
      experiments: 'Needs acadus-exp',
      overleaf: 'Ready',
      pdf: 'Needs a .tex file',
      rules: 'Needs an Acadus project',
    });
  });

  it('checks references and compiles in a folder that is no Acadus project', async () => {
    const files = { 'thesis/main.tex': '\\documentclass{book}\n', 'refs/all.bib': '@book{a}\n' };
    expect(await states(files, ['acadus-kb', 'latexmk'])).toMatchObject({
      numbers: 'Ready',
      references: 'Ready',
      pdf: 'Ready',
      template: 'Needs an Acadus project',
    });
  });

  it('says what is in use', async () => {
    const files = {
      '.acadus/manifest.yaml': 'version: 1\nproducers: []\n',
      '.acadus/experiments/sweep.yaml': 'id: sweep\n',
      '.acadus/rules.json': '{}\n',
      'paper/main.tex': '\\documentclass{article}\n\\usepackage{acadus}\n',
      'literature/acadus-kb.toml': '',
    };
    expect(
      await states(files, ['claude'], {
        'acadus.overleaf.remoteUrl': 'https://git.overleaf.com/x',
      }),
    ).toMatchObject({
      numbers: 'In use',
      papers: 'In use',
      experiments: 'In use',
      overleaf: 'In use',
      rewrites: 'In use',
      rules: 'In use',
      template: 'Ready',
      ideas: 'Ready',
    });
  });

  it('does not count a project for experiments as a tracked paper', async () => {
    const files = {
      '.acadus/manifest.yaml': 'version: 1\n',
      'paper/main.tex': '\\documentclass{article}\n',
    };
    expect(await states(files)).toMatchObject({ numbers: 'Ready' });
    expect(await states({ ...files, 'paper/acadus.sty': '' })).toMatchObject({ numbers: 'In use' });
  });

  it('needs an address for the endpoint backend and none when rewrites are off', async () => {
    const files = { '.acadus/manifest.yaml': 'version: 1\n' };
    const needs = 'Needs the claude program or an AI endpoint';
    const of = async (settings: Record<string, string>) =>
      (await states(files, ['claude'], settings))['rewrites'];
    expect(await of({ 'acadus.ai.backend': 'none' })).toBe(needs);
    expect(await of({ 'acadus.ai.backend': 'http' })).toBe(needs);
    expect(
      await of({ 'acadus.ai.backend': 'http', 'acadus.ai.http.baseUrl': 'https://example.org/v1' }),
    ).toBe('In use');
  });

  it('finds the manuscript that is already there', async () => {
    const thesis = await open({ 'thesis/thesis.tex': '\\documentclass{book}\n' });
    expect(await thesis.setup.findManuscript()).toEqual({
      root: 'thesis',
      document: 'thesis/thesis.tex',
    });
    const top = await open({ 'paper.tex': '\\documentclass{article}\n' });
    expect(await top.setup.findManuscript()).toEqual({ root: '.', document: 'paper.tex' });
    const none = await open({ 'a.py': '' });
    expect(await none.setup.findManuscript()).toBeUndefined();
  });

  it('keeps going when one check fails', async () => {
    const { setup, workspace } = await open({ 'a.bib': '' }, ['acadus-kb']);
    (workspace.get(AcadusExpKey) as AcadusExp).resolve = () => Promise.reject(new Error('no'));
    await writeFile(workspace.resolve('b.tex'), '');
    const facts = await setup.facts();
    expect([...facts].sort()).toEqual(['acadus-kb', 'bibliography', 'manuscript']);
  });
});
