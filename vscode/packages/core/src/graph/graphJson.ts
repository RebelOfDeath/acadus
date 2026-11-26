import type { JsonValue } from '../model/json';
import type {
  ArtifactDecl,
  Binding,
  Fingerprint,
  Producer,
  ProvenanceGraph,
} from '../model/provenance';
import { fingerprintSchema } from '../schemas/graph';
import { quoteJsonString } from '../manifest/JsonSelector';

/**
 * `.acadus/graph.json` as the Kotlin plugin writes and reads it. Kotlin: `ProvenanceGraphService.saveCache`
 * and `loadFingerprints`, with `Json { prettyPrint = true; ignoreUnknownKeys = true }` and the default
 * `encodeDefaults = false`. The file is shared with the PyCharm plugin and must stay byte-compatible:
 *
 * - four-space indent, `"key": value`, one array element per line, `[]` and `{}` for empty ones, no
 *   trailing newline;
 * - camelCase keys in the order of the Kotlin properties;
 * - properties that hold their default are left out (`interpreter` `project`, empty lists and maps, null
 *   optionals, `producedDirty` false, `fingerprintVersion` 1). `producedAtCommit` and `producedAtIso`
 *   have no default, so they are written even when null.
 */

type Printable = JsonValue | undefined;

/** The properties of a producer that differ from their default, in Kotlin's declaration order. */
function producerObject(p: Producer): Record<string, Printable> {
  const out: Record<string, Printable> = { id: p.id, script: p.script };
  if (p.interpreter !== 'project') out['interpreter'] = p.interpreter;
  if (p.inputs.length > 0) out['inputs'] = p.inputs;
  out['artifacts'] = p.artifacts.map(artifactObject);
  if (p.args.length > 0) out['args'] = p.args;
  if (Object.keys(p.env).length > 0) out['env'] = p.env;
  if (p.cwd !== null && p.cwd !== undefined) out['cwd'] = p.cwd;
  if (p.tests.length > 0) {
    out['tests'] = p.tests.map((t) => {
      const test: Record<string, JsonValue> = {};
      if (t.kb !== null && t.kb !== undefined) test['kb'] = t.kb;
      test['idea'] = t.idea;
      test['version'] = t.version;
      return test;
    });
  }
  if (p.run !== null && p.run !== undefined) out['run'] = p.run;
  if (p.params !== null && p.params !== undefined) out['params'] = p.params;
  if (p.paramsStyle !== null && p.paramsStyle !== undefined) out['paramsStyle'] = p.paramsStyle;
  if (p.target !== null && p.target !== undefined) out['target'] = p.target;
  return out;
}

function artifactObject(a: ArtifactDecl): Record<string, JsonValue> {
  const out: Record<string, JsonValue> = { id: a.id, kind: a.kind, path: a.path };
  if (a.selector !== null && a.selector !== undefined) out['selector'] = a.selector;
  if (a.format !== null && a.format !== undefined) out['format'] = a.format;
  return out;
}

function bindingObject(b: Binding): Record<string, JsonValue> {
  const out: Record<string, JsonValue> = {
    artifactId: b.artifactId,
    manuscriptPath: b.manuscriptPath,
    startOffset: b.startOffset,
    endOffset: b.endOffset,
    kind: b.kind,
  };
  if (b.renderedText !== null && b.renderedText !== undefined) out['renderedText'] = b.renderedText;
  return out;
}

function fingerprintObject(f: Fingerprint): Record<string, JsonValue> {
  const out: Record<string, JsonValue> = {
    producerId: f.producerId,
    inputsHash: f.inputsHash,
    outputsHash: f.outputsHash,
    producedAtCommit: f.producedAtCommit,
    producedAtIso: f.producedAtIso,
  };
  if (f.producedDirty) out['producedDirty'] = true;
  if (f.fingerprintVersion !== 1) out['fingerprintVersion'] = f.fingerprintVersion;
  return out;
}

const INDENT = '    ';

/** `JsonElement` pretty printing of kotlinx.serialization. */
function print(value: Printable, depth: number): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string') return quoteJsonString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  const inner = INDENT.repeat(depth + 1);
  const outer = INDENT.repeat(depth);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return `[\n${value.map((item) => inner + print(item, depth + 1)).join(',\n')}\n${outer}]`;
  }
  const entries = Object.entries(value).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return '{}';
  return `{\n${entries
    .map(([key, v]) => `${inner}${quoteJsonString(key)}: ${print(v, depth + 1)}`)
    .join(',\n')}\n${outer}}`;
}

/** The text Kotlin's `json.encodeToString(graph)` gives. */
export function encodeGraph(graph: ProvenanceGraph): string {
  const fingerprints: Record<string, JsonValue> = {};
  for (const [id, fingerprint] of Object.entries(graph.fingerprints)) {
    fingerprints[id] = fingerprintObject(fingerprint);
  }
  return print(
    {
      producers: graph.producers.map(producerObject) as JsonValue[],
      bindings: graph.bindings.map(bindingObject),
      fingerprints,
    },
    0,
  );
}

/** What reading the fingerprints of a `graph.json` found. */
export interface FingerprintLoad {
  fingerprints: Record<string, Fingerprint>;
  /** Why the file could not be read completely (see the problem text), or `null`. */
  failure: string | null;
}

/**
 * The fingerprints in `text`. Entries are decoded one at a time, so a single bad or outdated entry does not
 * cost the rest. Only `fingerprints` is read; producers and bindings are recomputed on every rebuild.
 */
export function decodeFingerprints(text: string): FingerprintLoad {
  const fingerprints: Record<string, Fingerprint> = {};
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch (error) {
    return { fingerprints, failure: `it is not valid JSON (${(error as Error).message})` };
  }
  if (typeof root !== 'object' || root === null || Array.isArray(root)) {
    return {
      fingerprints,
      failure: 'it is not valid JSON (the top level is not an object)',
    };
  }
  const entries = (root as Record<string, unknown>)['fingerprints'];
  if (typeof entries !== 'object' || entries === null || Array.isArray(entries)) {
    return { fingerprints, failure: 'it has no fingerprints object' };
  }
  let unreadable = 0;
  for (const [id, element] of Object.entries(entries)) {
    const parsed = fingerprintSchema.safeParse(element);
    if (!parsed.success) {
      unreadable++;
      continue;
    }
    const f = parsed.data;
    fingerprints[id] = {
      producerId: f.producerId,
      inputsHash: f.inputsHash,
      outputsHash: f.outputsHash,
      producedAtCommit: f.producedAtCommit,
      producedAtIso: f.producedAtIso,
      producedDirty: f.producedDirty,
      fingerprintVersion: f.fingerprintVersion,
    };
  }
  return {
    fingerprints,
    failure:
      unreadable > 0
        ? `${unreadable} fingerprint entr${unreadable === 1 ? 'y is' : 'ies are'} unreadable`
        : null,
  };
}
