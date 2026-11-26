import { describe, expect, it } from 'vitest';
import {
  type Producer,
  type ProvenanceGraph,
  type ProvenanceGraphService,
  ProvenanceGraphServiceKey,
} from '@acadus/core';
import { createTestWorkspace, type TestWorkspaceOptions } from '@acadus/core/testing';
import { Notifications, maybeHintMissingValuesFile } from '../../../src/notifications';

const producer: Producer = {
  id: 'train',
  script: 'train.py',
  interpreter: 'project',
  inputs: [],
  artifacts: [],
  args: [],
  env: {},
  tests: [],
};

function graphWith(producers: Producer[], paths: string[]): ProvenanceGraph {
  return {
    producers,
    bindings: paths.map((manuscriptPath) => ({
      artifactId: 'acc',
      manuscriptPath,
      startOffset: 0,
      endOffset: 1,
      kind: 'value' as const,
    })),
    fingerprints: {},
  };
}

function setup(graph: ProvenanceGraph | undefined, options: TestWorkspaceOptions = {}) {
  const registrations = graph
    ? [
        (registry: Parameters<NonNullable<TestWorkspaceOptions['registrations']>[number]>[0]) =>
          registry.register(
            ProvenanceGraphServiceKey,
            () => ({ graph: () => graph }) as unknown as ProvenanceGraphService,
          ),
      ]
    : [];
  const { workspace, platform } = createTestWorkspace({ registrations, ...options });
  const notifications = new Notifications({
    prompts: platform.prompts,
    log: platform.log,
    runCommand: () => Promise.resolve(),
    openFile: () => Promise.resolve(),
  });
  platform.prompts.lenient();
  return { workspace, platform, notifications };
}

describe('maybeHintMissingValuesFile (XC-14)', () => {
  it('shows the hint when the values file is missing and a tex file has a binding', async () => {
    const { workspace, platform, notifications } = setup(graphWith([producer], ['paper/main.tex']));
    expect(await maybeHintMissingValuesFile(workspace, notifications)).toBe(true);
    const call = platform.prompts.callsOf('notify')[0]?.args as { message: string; detail: string };
    expect(call.message).toBe('Acadus values file not generated yet');
    expect(call.detail).toContain('acadus-values.tex');
  });

  it('uses the configured values path', async () => {
    const { workspace, platform, notifications } = setup(graphWith([producer], ['main.tex']));
    await platform.settings.update(
      'acadus.latex.generatedValuesPath',
      'gen/values.tex',
      'workspace',
    );
    await maybeHintMissingValuesFile(workspace, notifications);
    const call = platform.prompts.callsOf('notify')[0]?.args as { detail: string };
    expect(call.detail).toContain('gen/values.tex');
  });

  it('shows nothing when the values file exists', async () => {
    const { workspace, platform, notifications } = setup(graphWith([producer], ['main.tex']), {
      files: { '/project/acadus-values.tex': '% values' },
    });
    expect(await maybeHintMissingValuesFile(workspace, notifications)).toBe(false);
    expect(platform.prompts.calls).toEqual([]);
  });

  it('shows nothing without a producer or without a binding in a tex file', async () => {
    for (const graph of [
      graphWith([], ['main.tex']),
      graphWith([producer], []),
      graphWith([producer], ['notes.md']),
    ]) {
      const { workspace, platform, notifications } = setup(graph);
      expect(await maybeHintMissingValuesFile(workspace, notifications)).toBe(false);
      expect(platform.prompts.calls).toEqual([]);
    }
  });

  it('accepts an upper-case tex extension', async () => {
    const { workspace, notifications } = setup(graphWith([producer], ['Paper/MAIN.TEX']));
    expect(await maybeHintMissingValuesFile(workspace, notifications)).toBe(true);
  });

  it('shows nothing after the user dismissed it for the project', async () => {
    const { workspace, platform, notifications } = setup(graphWith([producer], ['main.tex']));
    await platform.state.update('acadus.dismissed.missingValuesFile', true);
    expect(await maybeHintMissingValuesFile(workspace, notifications)).toBe(false);
    expect(platform.prompts.calls).toEqual([]);
  });

  it('skips silently when no graph service is registered', async () => {
    const { workspace, platform, notifications } = setup(undefined);
    expect(await maybeHintMissingValuesFile(workspace, notifications)).toBe(false);
    expect(platform.prompts.calls).toEqual([]);
  });
});
