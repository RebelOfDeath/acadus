import { isMap, isScalar, isSeq, LineCounter, parseDocument, type Node, type YAMLMap } from 'yaml';

/** A problem with the zero-based line it belongs to. */
export interface LocatedProblem {
  readonly message: string;
  readonly line: number;
}

interface ManifestIndex {
  /** Line of each producer's `id`, by id. */
  producers: Map<string, number>;
  /** Line of each producer entry, in order. */
  producerEntries: number[];
  /** Line of each artifact's `id` (or of its key in a `values` block), by id. */
  artifacts: Map<string, number>;
  /** The line of a syntax error, when the text does not parse. */
  syntaxErrorLine: number | undefined;
}

function textOf(node: unknown): string | undefined {
  return isScalar(node) && typeof node.value === 'string' ? node.value : undefined;
}

function lineOf(lineCounter: LineCounter, node: Node | null | undefined): number | undefined {
  const offset = node?.range?.[0];
  return offset === undefined ? undefined : lineCounter.linePos(offset).line - 1;
}

function mapGet(map: YAMLMap, key: string): unknown {
  return map.get(key, true);
}

/** Read the manifest text once and note where its producers and artifacts are. Never throws. */
export function indexManifest(text: string): ManifestIndex {
  const index: ManifestIndex = {
    producers: new Map(),
    producerEntries: [],
    artifacts: new Map(),
    syntaxErrorLine: undefined,
  };
  const lineCounter = new LineCounter();
  let document;
  try {
    document = parseDocument(text, { lineCounter });
  } catch {
    return index;
  }
  const firstError = document.errors[0];
  if (firstError?.linePos?.[0]) index.syntaxErrorLine = firstError.linePos[0].line - 1;
  const root = document.contents;
  if (!isMap(root)) return index;
  const producers = mapGet(root, 'producers');
  if (!isSeq(producers)) return index;
  for (const entry of producers.items) {
    const entryLine = lineOf(lineCounter, entry as Node);
    index.producerEntries.push(entryLine ?? 0);
    if (!isMap(entry)) continue;
    const idNode = mapGet(entry, 'id');
    const id = textOf(idNode);
    if (id !== undefined && !index.producers.has(id)) {
      index.producers.set(id, lineOf(lineCounter, idNode as Node) ?? entryLine ?? 0);
    }
    const artifacts = mapGet(entry, 'artifacts');
    if (!isSeq(artifacts)) continue;
    for (const artifact of artifacts.items) {
      if (!isMap(artifact)) continue;
      const artifactIdNode = mapGet(artifact, 'id');
      const artifactId = textOf(artifactIdNode);
      if (artifactId !== undefined && !index.artifacts.has(artifactId)) {
        index.artifacts.set(artifactId, lineOf(lineCounter, artifactIdNode as Node) ?? 0);
      }
      // `kind: values`: one artifact per key, with the id <prefix><key>.
      const entries = mapGet(artifact, 'entries');
      if (isMap(entries)) {
        const prefix = textOf(mapGet(artifact, 'prefix')) ?? '';
        for (const pair of entries.items) {
          const key = textOf(pair.key);
          if (key !== undefined && !index.artifacts.has(prefix + key)) {
            index.artifacts.set(prefix + key, lineOf(lineCounter, pair.key as Node) ?? 0);
          }
        }
      }
    }
  }
  return index;
}

/**
 * The line of the manifest that a problem message is about. The messages of the manifest parser and the graph
 * name what they are about (`Artifact 'acc' missing 'path'`, `Producer at index 2 missing 'id'`, a cycle of
 * producers) or carry the syntax error of the YAML parser; those map to the line of the producer, the
 * artifact, the list entry or the syntax error. A message that names nothing known goes to the first line.
 */
export function locateInManifest(index: ManifestIndex, message: string): number {
  if (/^Failed to read manifest/i.test(message) && index.syntaxErrorLine !== undefined) {
    return index.syntaxErrorLine;
  }
  const atLine = /\bat line (\d+)/i.exec(message);
  if (atLine?.[1] && /^Failed to read manifest/i.test(message)) return Number(atLine[1]) - 1;
  const byIndex = /Producer at index (\d+)/i.exec(message);
  if (byIndex?.[1]) return index.producerEntries[Number(byIndex[1])] ?? 0;
  const artifact = /Artifact '([^']+)'/.exec(message);
  if (artifact?.[1] && index.artifacts.has(artifact[1]))
    return index.artifacts.get(artifact[1]) ?? 0;
  const producer = /[Pp]roducer '([^']+)'/.exec(message);
  if (producer?.[1] && index.producers.has(producer[1]))
    return index.producers.get(producer[1]) ?? 0;
  const cycle = /^Producers (.+?) depend/.exec(message);
  if (cycle?.[1]) {
    for (const id of cycle[1].split(/,\s*/)) {
      const line = index.producers.get(id.trim());
      if (line !== undefined) return line;
    }
  }
  return 0;
}

/** Each problem with its line in the manifest text. */
export function locateProblems(
  text: string,
  problems: readonly { message: string }[],
): LocatedProblem[] {
  const index = indexManifest(text);
  return problems.map((problem) => ({
    message: problem.message,
    line: locateInManifest(index, problem.message),
  }));
}
