import type { Producer } from '../model/provenance';

/**
 * The producer graph: an edge `A -> B` exists when an input string of `B` equals the path of an artifact of
 * `A` exactly (no glob expansion, no normalisation) and `A != B`. Kotlin: `ProvenanceGraphService.producerDag`
 * and the functions below it. Ties and orders follow the Kotlin code exactly.
 */

/** Producer id to the producers that consume its artifacts. */
export function buildProducerDag(producers: readonly Producer[]): Map<string, Set<string>> {
  const artifactToProducer = new Map<string, string>();
  for (const p of producers) for (const a of p.artifacts) artifactToProducer.set(a.path, p.id);
  const dag = new Map<string, Set<string>>();
  const node = (id: string): Set<string> => {
    let set = dag.get(id);
    if (set === undefined) {
      set = new Set();
      dag.set(id, set);
    }
    return set;
  };
  for (const p of producers) {
    node(p.id);
    for (const input of p.inputs) {
      const upstream = artifactToProducer.get(input);
      if (upstream !== undefined && upstream !== p.id) node(upstream).add(p.id);
    }
  }
  return dag;
}

/**
 * Topological sort of `ids` plus all their transitive downstream dependencies (Kahn's algorithm; the ready
 * nodes at the start are taken in sorted id order). Nodes on a cycle fall back to declaration order.
 */
export function topologicalOrderOf(
  producers: readonly Producer[],
  dag: ReadonlyMap<string, ReadonlySet<string>>,
  ids: ReadonlySet<string>,
): string[] {
  const expanded = new Set<string>();
  const queue = [...ids];
  for (const id of queue) {
    if (expanded.has(id)) continue;
    expanded.add(id);
    for (const downstream of dag.get(id) ?? []) queue.push(downstream);
  }

  const inDegree = new Map<string, number>();
  for (const id of expanded) inDegree.set(id, 0);
  for (const id of expanded) {
    for (const downstream of dag.get(id) ?? []) {
      if (expanded.has(downstream)) inDegree.set(downstream, (inDegree.get(downstream) ?? 0) + 1);
    }
  }
  const ready = [...inDegree]
    .filter(([, degree]) => degree === 0)
    .map(([id]) => id)
    .sort();
  const result: string[] = [];
  for (const id of ready) {
    result.push(id);
    for (const downstream of dag.get(id) ?? []) {
      if (!expanded.has(downstream)) continue;
      const degree = (inDegree.get(downstream) ?? 1) - 1;
      inDegree.set(downstream, degree);
      if (degree === 0) ready.push(downstream);
    }
  }
  // Nodes on a cycle: declaration order.
  const done = new Set(result);
  const remaining = [...expanded].filter((id) => !done.has(id));
  if (remaining.length > 0) {
    const order = new Map(producers.map((p, index) => [p.id, index] as const));
    const position = (id: string): number => order.get(id) ?? -1;
    remaining.sort((a, b) => position(a) - position(b));
    result.push(...remaining);
  }
  return result;
}

/** Groups of producers that (transitively) consume each other's outputs, in declaration order. */
export function dependencyCyclesOf(
  producers: readonly Producer[],
  dag: ReadonlyMap<string, ReadonlySet<string>>,
): string[][] {
  const reach = new Map<string, Set<string>>();
  for (const start of dag.keys()) {
    const seen = new Set<string>();
    const queue = [...(dag.get(start) ?? [])];
    for (const id of queue) {
      if (seen.has(id)) continue;
      seen.add(id);
      for (const next of dag.get(id) ?? []) queue.push(next);
    }
    reach.set(start, seen);
  }
  const order = new Map(producers.map((p, index) => [p.id, index] as const));
  const position = (id: string): number => order.get(id) ?? -1;
  const onCycle = [...dag.keys()]
    .filter((id) => reach.get(id)?.has(id) === true)
    .sort((a, b) => position(a) - position(b));
  const grouped = new Set<string>();
  const cycles: string[][] = [];
  for (const id of onCycle) {
    if (grouped.has(id)) continue;
    const group = onCycle.filter(
      (other) =>
        other === id || (reach.get(id)?.has(other) === true && reach.get(other)?.has(id) === true),
    );
    for (const member of group) grouped.add(member);
    cycles.push(group);
  }
  return cycles;
}
