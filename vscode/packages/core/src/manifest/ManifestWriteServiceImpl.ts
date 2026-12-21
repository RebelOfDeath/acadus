import path from 'node:path';
import type { YAMLMap, YAMLSeq } from 'yaml';
import { type Document, isAlias, isMap, isScalar, isSeq, parseDocument } from 'yaml';
import type { AcadusWorkspace } from '../contracts/workspace';
import {
  type ManifestWriteOutcome,
  type ManifestWriteService,
  ProvenanceGraphServiceKey,
} from '../contracts/services';
import type { JsonObject } from '../model/json';
import type { ArtifactDecl, Producer } from '../model/provenance';
import { producerIdOfScript, runBlockForScript } from '../languages/scriptLanguages';
import { MANIFEST } from './ArtifactManifestParser';
import { YAML_PARSE_OPTIONS, YAML_STRING_OPTIONS } from './yamlValues';

/**
 * The manifest exists but is not a YAML mapping of the expected shape. Writing anyway would replace it
 * with a document holding only the new entry, so the write is aborted and the file is left as it is.
 * Kotlin: `ManifestWriteService.ManifestUnreadableException`.
 */
export class ManifestUnreadableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ManifestUnreadableError';
  }
}

const FILE_NAME = 'manifest.yaml';

/** A manifest as it was read: the document with its comments, and how the file was laid out. */
interface LoadedManifest {
  doc: Document;
  /** The file's text, or `null` when there was no file. */
  original: string | null;
  crlf: boolean;
  bom: boolean;
  indent: number;
  indentSeq: boolean;
}

type Mapping = YAMLMap<unknown, unknown>;

function isMapping(node: unknown): node is Mapping {
  return isMap(node);
}

/** The list under `key` of a map that was just given one. */
function seqAt(map: Mapping, key: string): YAMLSeq {
  const value: unknown = map.get(key, true);
  if (!isSeq(value)) throw new Error(`'${key}' is not a list`);
  return value;
}

/** The smallest indentation of any content line: the step this file's author uses. */
function detectIndent(text: string): number {
  let smallest = Number.POSITIVE_INFINITY;
  for (const line of text.split(/\r?\n/)) {
    const match = /^( +)\S/.exec(line);
    if (!match || line.trimStart().startsWith('#')) continue;
    smallest = Math.min(smallest, (match[1] ?? '').length);
  }
  return Number.isFinite(smallest) ? Math.max(2, Math.min(8, smallest)) : 2;
}

/** Whether block sequences sit at the indentation of their key (`producers:` then `- id:`), as SnakeYAML writes them. */
function detectIndentSeq(text: string): boolean {
  return !/^[A-Za-z_][\w-]*:[ \t]*(?:#.*)?\r?\n-[ \t]/m.test(text);
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The node behind an alias, or the node itself. */
function resolved(doc: Document, node: unknown): unknown {
  return isAlias(node) ? node.resolve(doc) : node;
}

/** Builds the maps and lists that go into a manifest. Plain objects become block-style nodes. */
function artifactNode(doc: Document, artifact: ArtifactDecl): unknown {
  const map: Record<string, string> = {
    id: artifact.id,
    kind: artifact.kind,
    path: artifact.path,
  };
  if (artifact.selector !== null && artifact.selector !== undefined)
    map['selector'] = artifact.selector;
  if (artifact.format !== null && artifact.format !== undefined) map['format'] = artifact.format;
  return doc.createNode(map);
}

/** Make a flow list that holds maps (or nothing) a block list, so a new entry is laid out like the others. */
function openFlowSeq(seq: YAMLSeq): void {
  if (!seq.flow) return;
  const items = seq.items;
  if (items.length === 0 || items.every((item) => isMap(item))) {
    seq.flow = false;
    for (const item of items) if (isMap(item)) item.flow = false;
  }
}

/**
 * Safe, merging writes to `.acadus/manifest.yaml`. Kotlin: `engine/ManifestWriteService.kt`.
 *
 * - Unknown keys, key order, comments and quoting of what the file already says are kept. (The Kotlin
 *   writer dumps the whole document again and loses comments.)
 * - A new artifact id that collides gets a suffix (`_2`, `_3`) and the collision is reported.
 * - The file is replaced atomically.
 * - A manifest that cannot be read as a mapping is never overwritten ({@link ManifestUnreadableError}).
 * - The graph is rebuilt after each write, so the next call sees it.
 *
 * Writes run one at a time: each reads the file after the previous one finished.
 */
export class ManifestWriteServiceImpl implements ManifestWriteService {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly workspace: AcadusWorkspace) {}

  private get file(): string {
    return this.workspace.resolve(...MANIFEST.split('/'));
  }

  declareArtifact(request: {
    script: string;
    producerId?: string | null;
    artifact: ArtifactDecl;
    extraInputs?: readonly string[];
  }): Promise<ManifestWriteOutcome> {
    return this.serialized(async () => {
      const { script, artifact } = request;
      const extraInputs = request.extraInputs ?? [];
      const problems: string[] = [];
      const loaded = await this.load();
      const doc = loaded.doc;
      const producerId = request.producerId ?? producerIdOfScript(script);
      const producers = this.listAt(doc, doc.contents as Mapping, 'producers');
      const existing = this.findProducer(doc, producers, producerId);

      const uniqueId = this.uniqueArtifactId(doc, artifact.id, producerId, problems);
      const node = artifactNode(doc, { ...artifact, id: uniqueId });

      let created: boolean;
      if (existing) {
        this.listAt(doc, existing, 'artifacts').add(node);
        created = false;
      } else {
        // An R, Julia, MATLAB/Octave or Stata script is a `run:` block (manifest version 2); Python stays `script:`.
        const run = this.runBlockFor(script, null);
        const producer: Record<string, unknown> = run
          ? { id: producerId, run }
          : { id: producerId, script };
        if (extraInputs.length > 0) producer['inputs'] = [...extraInputs];
        const producerNode = doc.createNode(producer) as Mapping;
        producerNode.set('artifacts', doc.createNode([]));
        seqAt(producerNode, 'artifacts').add(node);
        producers.add(producerNode);
        if (run) this.raiseVersion(doc.contents as Mapping);
        created = true;
      }

      await this.save(loaded);
      await this.rebuild();
      return { producerId, artifactId: uniqueId, created, problems };
    });
  }

  registerProducer(producer: Producer): Promise<ManifestWriteOutcome> {
    return this.serialized(async () => {
      const problems: string[] = [];
      const loaded = await this.load();
      const doc = loaded.doc;
      const producers = this.listAt(doc, doc.contents as Mapping, 'producers');
      const existing = this.findProducer(doc, producers, producer.id);
      const firstId = producer.artifacts[0]?.id ?? '';

      if (existing) {
        // Merge artifacts into the existing producer.
        const existingArtifacts = this.listAt(doc, existing, 'artifacts');
        for (const artifact of producer.artifacts) {
          const uniqueId = this.uniqueArtifactId(doc, artifact.id, producer.id, problems);
          existingArtifacts.add(artifactNode(doc, { ...artifact, id: uniqueId }));
        }
        await this.save(loaded);
        await this.rebuild();
        return { producerId: producer.id, artifactId: firstId, created: false, problems };
      }

      const run = this.runBlockFor(producer.script, producer.run ?? null, producer.interpreter);
      const map: Record<string, unknown> = run
        ? { id: producer.id, run }
        : { id: producer.id, script: producer.script };
      if (!run && producer.interpreter !== 'project') map['interpreter'] = producer.interpreter;
      if (producer.inputs.length > 0) map['inputs'] = [...producer.inputs];
      const producerNode = doc.createNode(map) as Mapping;
      // The ids are made unique against the manifest as it stands, before this producer is added.
      const artifactNodes = producer.artifacts.map((artifact) => {
        const uniqueId = this.uniqueArtifactId(doc, artifact.id, producer.id, problems);
        return artifactNode(doc, { ...artifact, id: uniqueId });
      });
      producerNode.set('artifacts', doc.createNode([]));
      const list = seqAt(producerNode, 'artifacts');
      for (const node of artifactNodes) list.add(node);
      producers.add(producerNode);
      if (run) this.raiseVersion(doc.contents as Mapping);

      await this.save(loaded);
      await this.rebuild();
      return { producerId: producer.id, artifactId: firstId, created: true, problems };
    });
  }

  declareExperimentValue(request: {
    producerId: string;
    runBlock: JsonObject;
    inputs: readonly string[];
    artifact: ArtifactDecl;
  }): Promise<ManifestWriteOutcome> {
    return this.serialized(async () => {
      const { producerId, runBlock, inputs, artifact } = request;
      const problems: string[] = [];
      const loaded = await this.load();
      const doc = loaded.doc;
      const root = doc.contents as Mapping;
      const producers = this.listAt(doc, root, 'producers');
      const existing = this.findProducer(doc, producers, producerId);

      if (existing) {
        const artifacts = this.listAt(doc, existing, 'artifacts');
        for (const item of artifacts.items) {
          const map = resolved(doc, item);
          if (!isMapping(map)) continue;
          // `selector` absent equals a null selector, as in Kotlin's `it["selector"] == artifact.selector`.
          const selector = map.get('selector') ?? null;
          if (map.get('path') === artifact.path && selector === (artifact.selector ?? null)) {
            const id = map.get('id');
            return {
              producerId,
              artifactId: typeof id === 'string' ? id : '',
              created: false,
              problems,
            };
          }
        }
        const id = this.uniqueArtifactId(doc, artifact.id, producerId, problems);
        artifacts.add(artifactNode(doc, { ...artifact, id }));
        this.raiseVersion(root);
        await this.save(loaded);
        await this.rebuild();
        return { producerId, artifactId: id, created: false, problems };
      }

      const id = this.uniqueArtifactId(doc, artifact.id, producerId, problems);
      const map: Record<string, unknown> = { id: producerId, run: runBlock };
      if (inputs.length > 0) map['inputs'] = [...inputs];
      const producerNode = doc.createNode(map) as Mapping;
      producerNode.set('artifacts', doc.createNode([]));
      seqAt(producerNode, 'artifacts').add(artifactNode(doc, { ...artifact, id }));
      producers.add(producerNode);
      this.raiseVersion(root);
      await this.save(loaded);
      await this.rebuild();
      return { producerId, artifactId: id, created: true, problems };
    });
  }

  repointArtifact(
    artifactId: string,
    artifactPath: string,
    selector?: string | null,
  ): Promise<boolean> {
    return this.serialized(async () => {
      const loaded = await this.load();
      const doc = loaded.doc;
      const producers = this.listAt(doc, doc.contents as Mapping, 'producers');
      let changed = false;
      for (const producerItem of producers.items) {
        const producer = resolved(doc, producerItem);
        if (!isMapping(producer)) continue;
        const artifacts = producer.get('artifacts', true);
        if (!isSeq(artifacts)) continue;
        for (const item of artifacts.items) {
          const artifact = resolved(doc, item);
          if (!isMapping(artifact) || artifact.get('id') !== artifactId) continue;
          artifact.set('path', artifactPath);
          if (selector !== null && selector !== undefined) artifact.set('selector', selector);
          changed = true;
        }
      }
      if (changed) {
        await this.save(loaded);
        await this.rebuild();
      }
      return changed;
    });
  }

  // --- Internals ---

  /**
   * The `run:` block of a new producer: the one the producer carries, else the block for the script's extension
   * (`acadus.languages.mPreference` decides MATLAB or Octave for `.m`). `null` for a Python script, which keeps
   * `script:`. A custom interpreter goes into the block.
   */
  private runBlockFor(
    script: string,
    given: JsonObject | null,
    interpreter?: string,
  ): JsonObject | null {
    const run =
      given ??
      runBlockForScript(
        script,
        this.workspace.platform.settings.get('acadus.languages.mPreference'),
      );
    if (run === null) return null;
    return interpreter !== undefined &&
      interpreter !== 'project' &&
      run['interpreter'] === undefined
      ? { ...run, interpreter }
      : run;
  }

  private serialized<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /**
   * The manifest as a document, or an empty one when there is no file or it holds nothing (a file with only
   * comments keeps them). Throws {@link ManifestUnreadableError} for YAML that does not parse and for a
   * document that is not a mapping.
   */
  private async load(): Promise<LoadedManifest> {
    const fs = this.workspace.platform.fs;
    let text: string;
    try {
      text = await fs.readText(this.file);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
      const doc = parseDocument('', YAML_PARSE_OPTIONS);
      this.ensureMapping(doc);
      return { doc, original: null, crlf: false, bom: false, indent: 2, indentSeq: true };
    }
    const bom = text.charCodeAt(0) === 0xfeff;
    const body = bom ? text.slice(1) : text;
    const doc = parseDocument(body, YAML_PARSE_OPTIONS);
    const first = doc.errors[0];
    if (first) {
      throw new ManifestUnreadableError(
        `${FILE_NAME} is not valid YAML, so it was left unchanged: ${first.message}`,
      );
    }
    if (doc.contents === null) {
      // A blank file, or one that holds only comments: start the document, keeping the comments.
      this.ensureMapping(doc);
    } else if (!isMapping(doc.contents)) {
      throw new ManifestUnreadableError(
        `${FILE_NAME} must be a YAML mapping with a 'producers' list, so it was left unchanged.`,
      );
    }
    return {
      doc,
      original: text,
      crlf: body.includes('\r\n'),
      bom,
      indent: detectIndent(body),
      indentSeq: detectIndentSeq(body),
    };
  }

  /** `version: 1` and `producers: []`, the document a manifest starts as. */
  private ensureMapping(doc: Document): void {
    doc.contents = doc.createNode({ version: 1, producers: [] });
  }

  /**
   * The list under `key`, created when absent (or null, as `producers:` with only comments below it is).
   * Anything else there is a hand-edit this must not overwrite.
   */
  private listAt(doc: Document, map: Mapping, key: string): YAMLSeq {
    const value = map.get(key, true);
    if (value === undefined || value === null || (isScalar(value) && value.value === null)) {
      const seq = doc.createNode([]) as YAMLSeq;
      if (isScalar(value)) {
        // Keep what the author wrote after `producers:` (the scaffold's example comments).
        seq.commentBefore = value.commentBefore ?? undefined;
        const comment = value.comment;
        if (comment) seq.comment = comment;
      }
      map.set(key, seq);
      return seq;
    }
    const target = resolved(doc, value);
    if (isSeq(target)) {
      openFlowSeq(target);
      return target;
    }
    throw new ManifestUnreadableError(
      `'${key}' in the manifest must be a list, so the manifest was left unchanged.`,
    );
  }

  private findProducer(doc: Document, producers: YAMLSeq, id: string): Mapping | undefined {
    for (const item of producers.items) {
      const map = resolved(doc, item);
      if (isMapping(map) && map.get('id') === id) return map;
    }
    return undefined;
  }

  /** `version: 2`, since a `run:` block needs it (version 2 is a superset, so a version 1 file is raised). */
  private raiseVersion(root: Mapping): void {
    const current = root.get('version', true);
    if (isScalar(current)) {
      if (current.value !== 2) current.value = 2;
    } else {
      root.set('version', 2);
    }
  }

  private artifactIds(doc: Document): Set<string> {
    const ids = new Set<string>();
    const root = doc.contents;
    if (!isMapping(root)) return ids;
    const producers = root.get('producers', true);
    if (!isSeq(producers)) return ids;
    for (const item of producers.items) {
      const producer = resolved(doc, item);
      if (!isMapping(producer)) continue;
      const artifacts = producer.get('artifacts', true);
      if (!isSeq(artifacts)) continue;
      for (const entry of artifacts.items) {
        const artifact = resolved(doc, entry);
        if (!isMapping(artifact)) continue;
        const id = artifact.get('id');
        if (typeof id === 'string') ids.add(id);
      }
    }
    return ids;
  }

  private uniqueArtifactId(
    doc: Document,
    desiredId: string,
    producerId: string,
    problems: string[],
  ): string {
    const all = this.artifactIds(doc);
    if (!all.has(desiredId)) return desiredId;
    let suffix = 2;
    while (all.has(`${desiredId}_${suffix}`)) suffix++;
    const newId = `${desiredId}_${suffix}`;
    problems.push(
      `Artifact id '${desiredId}' already exists in producer '${producerId}'; using '${newId}'`,
    );
    return newId;
  }

  /** Write the document back, in the line-ending style and with the indentation the file had. */
  private async save(loaded: LoadedManifest): Promise<void> {
    let text = loaded.doc.toString({
      ...YAML_STRING_OPTIONS,
      indent: loaded.indent,
      indentSeq: loaded.indentSeq,
    });
    if (loaded.crlf) text = text.replace(/\r?\n/g, '\r\n');
    if (loaded.bom) text = String.fromCharCode(0xfeff) + text;
    if (loaded.original !== null && text === loaded.original) return;
    const fs = this.workspace.platform.fs;
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFileAtomic(this.file, text);
  }

  /** Rebuild the graph so the next call sees the write. A failed rebuild does not undo the write. */
  private async rebuild(): Promise<void> {
    try {
      await this.workspace.get(ProvenanceGraphServiceKey).rebuild();
    } catch (error) {
      this.workspace.platform.log.error(
        error instanceof Error
          ? error
          : `Rebuilding the graph after a manifest write failed: ${describeError(error)}`,
      );
    }
  }
}
