import type { ArtifactDecl, Binding, ManifestProblem, Producer, StaleStatus } from '@acadus/core';
import type { ProjectSnapshot } from '../../../src/views/ProjectModel';

export function producer(id: string, overrides: Partial<Producer> = {}): Producer {
  return {
    id,
    script: `scripts/${id}.py`,
    interpreter: 'project',
    inputs: [],
    artifacts: [],
    args: [],
    env: {},
    tests: [],
    ...overrides,
  };
}

export function artifact(id: string, overrides: Partial<ArtifactDecl> = {}): ArtifactDecl {
  return { id, kind: 'value', path: `results/${id}.json`, ...overrides };
}

export function binding(
  artifactId: string,
  manuscriptPath = 'paper/main.tex',
  startOffset = 10,
): Binding {
  return { artifactId, manuscriptPath, startOffset, endOffset: startOffset + 5, kind: 'value' };
}

export function snapshot(
  parts: {
    producers?: Producer[];
    bindings?: Binding[];
    stale?: StaleStatus[];
    problems?: ManifestProblem[];
    pdfCurrent?: boolean;
  } = {},
): ProjectSnapshot {
  return {
    name: 'iris',
    root: '/p',
    graph: { producers: parts.producers ?? [], bindings: parts.bindings ?? [], fingerprints: {} },
    problems: parts.problems ?? [],
    stale: parts.stale ?? [],
    facts: { pdfCurrent: parts.pdfCurrent, knowledgeBase: undefined },
    live: true,
  };
}
