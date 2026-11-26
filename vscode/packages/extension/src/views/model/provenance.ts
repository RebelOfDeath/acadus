import { producerRunSummary, type ArtifactDecl, type Producer } from '@acadus/core';
import {
  freshnessOfReason,
  type FreshnessState,
  type StaleReasonName,
} from '@acadus/webview-ui/protocol';
import type { ProjectSnapshot } from '../ProjectModel';
import { reasonText } from '../reasons';

export type ProvenanceKind = 'producer' | 'inputs' | 'input' | 'artifact' | 'binding';

/**
 * One node of the Provenance tree, as plain data (parity item PRV-34). Kotlin: `AcadusNode` and
 * `ProvenancePanel.refresh`. Every node carries what a command needs: the producer, the artifact, the file.
 */
export interface ProvenanceNode {
  /** Stable across refreshes, so the editor keeps the expanded state. */
  readonly id: string;
  readonly kind: ProvenanceKind;
  readonly label: string;
  readonly description?: string;
  readonly producerId?: string;
  readonly artifactId?: string;
  /** For producer (its script), input and binding: the project-relative file. */
  readonly path?: string;
  /** For a binding: the offset in the manuscript text (with `\n` line ends). */
  readonly offset?: number;
  /** For an artifact. */
  readonly freshness?: FreshnessState;
  readonly reason?: StaleReasonName;
  readonly artifactKind?: ArtifactDecl['kind'];
  /** Whether the producer runs a command rather than a script (no file to open, so it opens the manifest). */
  readonly isCommand?: boolean;
  readonly expanded: boolean;
  readonly children: readonly ProvenanceNode[];
}

/** The tree for a snapshot: producers, each with its inputs and artifacts, each artifact with its bindings. */
export function buildProvenance(snapshot: ProjectSnapshot): ProvenanceNode[] {
  const staleByArtifact = new Map<string, StaleReasonName>(
    snapshot.stale.map((status) => [status.artifactId, status.reason]),
  );
  return snapshot.graph.producers.map((producer) =>
    producerNode(producer, snapshot, staleByArtifact),
  );
}

function producerNode(
  producer: Producer,
  snapshot: ProjectSnapshot,
  stale: ReadonlyMap<string, StaleReasonName>,
): ProvenanceNode {
  const children: ProvenanceNode[] = [];
  if (producer.inputs.length > 0) {
    children.push({
      id: `inputs:${producer.id}`,
      kind: 'inputs',
      label: 'Inputs',
      description: String(producer.inputs.length),
      producerId: producer.id,
      expanded: false,
      children: producer.inputs.map((input) => ({
        id: `input:${producer.id}:${input}`,
        kind: 'input',
        label: input,
        producerId: producer.id,
        path: input,
        expanded: false,
        children: [],
      })),
    });
  }
  for (const artifact of producer.artifacts) {
    const reason = stale.get(artifact.id) ?? 'NONE';
    const seen = new Set<string>();
    const bindings: ProvenanceNode[] = [];
    for (const binding of snapshot.graph.bindings) {
      if (binding.artifactId !== artifact.id || seen.has(binding.manuscriptPath)) continue;
      seen.add(binding.manuscriptPath);
      bindings.push({
        id: `binding:${artifact.id}:${binding.manuscriptPath}`,
        kind: 'binding',
        label: `used in ${binding.manuscriptPath}`,
        producerId: producer.id,
        artifactId: artifact.id,
        path: binding.manuscriptPath,
        offset: binding.startOffset,
        expanded: false,
        children: [],
      });
    }
    const reasonSuffix = reason === 'NONE' ? '' : `  ${reasonText(reason).toLowerCase()}`;
    children.push({
      id: `artifact:${artifact.id}`,
      kind: 'artifact',
      label: artifact.id,
      description: `${artifact.kind}, ${artifact.path}${reasonSuffix}`,
      producerId: producer.id,
      artifactId: artifact.id,
      path: artifact.path,
      artifactKind: artifact.kind,
      freshness: freshnessOfReason(reason),
      reason,
      expanded: false,
      children: bindings,
    });
  }
  return {
    id: `producer:${producer.id}`,
    kind: 'producer',
    label: producer.id,
    description: producerRunSummary(producer),
    producerId: producer.id,
    path: producer.script.length > 0 ? producer.script : undefined,
    isCommand: producer.script.length === 0,
    expanded: true,
    children,
  };
}

/** Counts shown by the Overview and the title of the view. */
export function countProject(snapshot: ProjectSnapshot): {
  producers: number;
  artifacts: number;
  bindings: number;
} {
  return {
    producers: snapshot.graph.producers.length,
    artifacts: snapshot.graph.producers.reduce((sum, p) => sum + p.artifacts.length, 0),
    bindings: snapshot.graph.bindings.length,
  };
}
