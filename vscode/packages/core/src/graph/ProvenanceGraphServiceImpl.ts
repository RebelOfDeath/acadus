import path from 'node:path';
import type { CancellationToken } from '../contracts/cancellation';
import { throwIfCancelled } from '../contracts/cancellation';
import type { Disposable } from '../contracts/disposable';
import type { Event } from '../contracts/cancellation';
import type { AcadusWorkspace } from '../contracts/workspace';
import { serviceKey } from '../contracts/workspace';
import { type ProvenanceGraphService, StalenessDetectorKey } from '../contracts/services';
import { Emitter } from '../runtime/Emitter';
import type { ManifestProblem } from '../model/problems';
import type {
  ArtifactDecl,
  Binding,
  Fingerprint,
  Producer,
  ProvenanceGraph,
} from '../model/provenance';
import { ArtifactManifestParser } from '../manifest/ArtifactManifestParser';
import { BindingSourceKey } from './bindingSource';
import { compileGlob, isGlobInput } from './glob';
import { decodeFingerprints, encodeGraph } from './graphJson';
import { buildProducerDag, dependencyCyclesOf, topologicalOrderOf } from './producerOrder';

const GRAPH_FILE = '.acadus/graph.json';
const CORRUPT_FILE = '.acadus/graph.json.corrupt';

/** Problems announced by a rebuild: the ones not announced before, and all of them. */
export interface ProblemAnnouncement {
  added: readonly ManifestProblem[];
  all: readonly ManifestProblem[];
}

/**
 * The graph announces problems that are new since the last rebuild (XC-05). The shell turns the event into
 * a notification. This is a service of its own until `AcadusEventMap` has a `problemsChanged` event.
 */
export interface GraphProblemAnnouncements {
  readonly onDidAnnounceProblems: Event<ProblemAnnouncement>;
}
export const GraphProblemAnnouncementsKey =
  serviceKey<GraphProblemAnnouncements>('acadus.graphProblems');

function problemKey(problem: ManifestProblem): string {
  return `${problem.path ?? ''}\u0000${problem.message}`;
}

const EMPTY_GRAPH: ProvenanceGraph = { producers: [], bindings: [], fingerprints: {} };

/** What a graph generation knows about paths, built once so a file event costs lookups, not scans. */
interface GraphIndex {
  /** Exact input and script paths to producer positions. */
  exact: Map<string, number[]>;
  globs: { position: number; matches: (path: string) => boolean }[];
  artifactPaths: Map<string, number[]>;
  producerByArtifact: Map<string, Producer>;
  declByArtifact: Map<string, ArtifactDecl>;
  bindingsByArtifact: Map<string, Binding[]>;
  producerById: Map<string, Producer>;
}

function buildIndex(graph: ProvenanceGraph): GraphIndex {
  const exact = new Map<string, number[]>();
  const artifactPaths = new Map<string, number[]>();
  const globs: GraphIndex['globs'] = [];
  const producerByArtifact = new Map<string, Producer>();
  const declByArtifact = new Map<string, ArtifactDecl>();
  const producerById = new Map<string, Producer>();
  const add = (map: Map<string, number[]>, key: string, position: number): void => {
    const list = map.get(key);
    if (list === undefined) map.set(key, [position]);
    else if (list[list.length - 1] !== position) list.push(position);
  };
  graph.producers.forEach((producer, position) => {
    if (!producerById.has(producer.id)) producerById.set(producer.id, producer);
    add(exact, producer.script, position);
    for (const input of producer.inputs) {
      add(exact, input, position);
      if (isGlobInput(input)) {
        const matches = compileGlob(input);
        if (matches) globs.push({ position, matches });
      }
    }
    for (const artifact of producer.artifacts) {
      add(artifactPaths, artifact.path, position);
      if (!producerByArtifact.has(artifact.id)) {
        producerByArtifact.set(artifact.id, producer);
        declByArtifact.set(artifact.id, artifact);
      }
    }
  });
  const bindingsByArtifact = new Map<string, Binding[]>();
  for (const binding of graph.bindings) {
    const list = bindingsByArtifact.get(binding.artifactId);
    if (list === undefined) bindingsByArtifact.set(binding.artifactId, [binding]);
    else list.push(binding);
  }
  return {
    exact,
    globs,
    artifactPaths,
    producerByArtifact,
    declByArtifact,
    bindingsByArtifact,
    producerById,
  };
}

const SUPERSEDED = Symbol('superseded');

/**
 * The graph of producers, artifacts, bindings and fingerprints of one project. Kotlin:
 * `engine/ProvenanceGraphService.kt`.
 *
 * `rebuild` reads the manifest, the run records and the bindings, loads the fingerprints from
 * `.acadus/graph.json`, saves the cache and announces problems. A rebuild that is overtaken by a newer call
 * stops at its next step and returns the newer one's result, so a burst of events leaves one result and one
 * `graphRebuilt` (XC-36).
 */
export class ProvenanceGraphServiceImpl
  implements ProvenanceGraphService, GraphProblemAnnouncements, Disposable
{
  private currentGraph: ProvenanceGraph = EMPTY_GRAPH;
  private index: GraphIndex = buildIndex(EMPTY_GRAPH);
  private currentProblems: readonly ManifestProblem[] = [];
  private announced: ReadonlySet<string> = new Set();
  private generation = 0;
  private latest: Promise<ProvenanceGraph> | undefined;
  private lastSaved: string | undefined;
  private readonly parser: ArtifactManifestParser;
  private readonly announcements = new Emitter<ProblemAnnouncement>();
  private disposed = false;

  readonly onDidAnnounceProblems: Event<ProblemAnnouncement> = this.announcements.event;

  constructor(private readonly workspace: AcadusWorkspace) {
    this.parser = new ArtifactManifestParser(
      workspace.platform.fs,
      workspace.root,
      workspace.platform.clock,
    );
  }

  graph(): ProvenanceGraph {
    return this.currentGraph;
  }

  problems(): readonly ManifestProblem[] {
    return this.currentProblems;
  }

  rebuild(token?: CancellationToken): Promise<ProvenanceGraph> {
    const mine = ++this.generation;
    const run = this.run(mine, token).then((result) =>
      result === SUPERSEDED ? (this.latest ?? Promise.resolve(this.currentGraph)) : result,
    );
    this.latest = run;
    return run;
  }

  private async run(
    mine: number,
    token: CancellationToken | undefined,
  ): Promise<ProvenanceGraph | typeof SUPERSEDED> {
    const stillCurrent = (): boolean => mine === this.generation && !this.disposed;
    const bindingSource = this.workspace.tryGet(BindingSourceKey);

    const manifest = await this.parser.parse();
    throwIfCancelled(token);
    if (!stillCurrent()) return SUPERSEDED;

    const bindingProblems: ManifestProblem[] = [];
    let bindings: Binding[] = [];
    if (bindingSource) {
      const parsed = await bindingSource.parseAll(token);
      bindings = parsed.bindings;
      for (const p of parsed.problems) bindingProblems.push({ message: p.message, path: p.file });
      throwIfCancelled(token);
      if (!stillCurrent()) return SUPERSEDED;
    }

    const cacheProblems: ManifestProblem[] = [];
    const fingerprints = await this.loadFingerprints(cacheProblems);
    throwIfCancelled(token);
    if (!stillCurrent()) return SUPERSEDED;

    const graph: ProvenanceGraph = { producers: manifest.producers, bindings, fingerprints };
    this.setGraph(graph);
    await this.saveCache(graph);

    const dag = buildProducerDag(graph.producers);
    const cycles = dependencyCyclesOf(graph.producers, dag).map<ManifestProblem>((cycle) => ({
      message:
        `Producers ${cycle.join(', ')} depend on each other's outputs in a cycle, ` +
        'so Regenerate All Stale runs them in manifest order.',
    }));
    this.publishProblems([...manifest.problems, ...bindingProblems, ...cycles, ...cacheProblems]);
    if (!this.disposed) this.workspace.platform.events.emit('graphRebuilt');
    return graph;
  }

  private setGraph(graph: ProvenanceGraph): void {
    this.currentGraph = graph;
    this.index = buildIndex(graph);
  }

  /** Remember the problems of this rebuild and announce the ones that were not there before. */
  private publishProblems(found: ManifestProblem[]): void {
    this.currentProblems = found;
    const fresh = found.filter((p) => !this.announced.has(problemKey(p)));
    this.announced = new Set(found.map(problemKey));
    if (fresh.length > 0 && !this.disposed) {
      this.announcements.fire({ added: fresh, all: found });
    }
  }

  producerForArtifact(artifactId: string): Producer | undefined {
    return this.index.producerByArtifact.get(artifactId);
  }

  artifactDecl(artifactId: string): ArtifactDecl | undefined {
    return this.index.declByArtifact.get(artifactId);
  }

  bindingsForArtifact(artifactId: string): Binding[] {
    return [...(this.index.bindingsByArtifact.get(artifactId) ?? [])];
  }

  private idsAt(positions: Iterable<number>): Set<string> {
    const producers = this.currentGraph.producers;
    return new Set(
      [...new Set(positions)]
        .sort((a, b) => a - b)
        .map((position) => (producers[position] as Producer).id),
    );
  }

  /**
   * Producers whose `inputs` contain the path, whose `script` equals it, or one of whose input globs
   * matches it (the JDK `glob:` syntax). Args that name files are tracked by the hash but not here.
   */
  dependentsOf(changedPath: string): Set<string> {
    return this.idsAt(this.dependentPositions(changedPath));
  }

  private dependentPositions(changedPath: string): number[] {
    const positions = [...(this.index.exact.get(changedPath) ?? [])];
    for (const glob of this.index.globs)
      if (glob.matches(changedPath)) positions.push(glob.position);
    return positions;
  }

  /**
   * The producers whose status a change to `changedPath` can alter: those that read it and the one whose
   * artifact it is (an output deleted or changed outside a run).
   */
  affectedBy(changedPath: string): Set<string> {
    return this.idsAt([
      ...this.dependentPositions(changedPath),
      ...(this.index.artifactPaths.get(changedPath) ?? []),
    ]);
  }

  /** Producer id to the producers that consume its artifacts. */
  producerDag(): Map<string, Set<string>> {
    return buildProducerDag(this.currentGraph.producers);
  }

  topologicalOrder(ids: ReadonlySet<string>): string[] {
    return topologicalOrderOf(this.currentGraph.producers, this.producerDag(), ids);
  }

  /** Groups of producers that (transitively) consume each other's outputs, in declaration order. */
  dependencyCycles(): string[][] {
    return dependencyCyclesOf(this.currentGraph.producers, this.producerDag());
  }

  producerById(id: string): Producer | undefined {
    return this.index.producerById.get(id);
  }

  async updateFingerprint(producerId: string, fingerprint: Fingerprint): Promise<void> {
    const fingerprints = { ...this.currentGraph.fingerprints, [producerId]: fingerprint };
    this.currentGraph = { ...this.currentGraph, fingerprints };
    // Drop the snapshot entries first so no reader sees a stale one next to the new fingerprint.
    this.workspace.tryGet(StalenessDetectorKey)?.invalidateSnapshotForProducer(producerId);
    await this.saveCache(this.currentGraph);
  }

  /**
   * Reads the fingerprints back from `graph.json` (producers and bindings are recomputed on every rebuild
   * anyway). When anything is unreadable, the file is copied to `graph.json.corrupt` before the next save
   * overwrites it, fingerprints this session already holds fill the gaps, and a problem is added.
   */
  private async loadFingerprints(
    problems: ManifestProblem[],
  ): Promise<Record<string, Fingerprint>> {
    const fs = this.workspace.platform.fs;
    const cacheFile = this.workspace.resolve(...GRAPH_FILE.split('/'));
    let bytes: Uint8Array;
    try {
      bytes = await fs.readFile(cacheFile);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') return {};
      bytes = new Uint8Array();
      return this.reportUnreadable(
        cacheFile,
        bytes,
        `it could not be read (${(error as Error).message})`,
        {},
        problems,
      );
    }
    const { fingerprints, failure } = decodeFingerprints(new TextDecoder().decode(bytes));
    if (failure === null) return fingerprints;
    return this.reportUnreadable(cacheFile, bytes, failure, fingerprints, problems);
  }

  private async reportUnreadable(
    cacheFile: string,
    bytes: Uint8Array,
    failure: string,
    loaded: Record<string, Fingerprint>,
    problems: ManifestProblem[],
  ): Promise<Record<string, Fingerprint>> {
    const fs = this.workspace.platform.fs;
    try {
      if (bytes.length > 0) {
        await fs.writeFileAtomic(this.workspace.resolve(...CORRUPT_FILE.split('/')), bytes);
      }
    } catch {
      // A copy that cannot be made does not hide the problem.
    }
    problems.push({
      message:
        `.acadus/graph.json could not be fully read because ${failure}. A copy was saved as ` +
        '.acadus/graph.json.corrupt. Artifacts whose fingerprints were lost show as never ' +
        'produced until they are regenerated.',
      path: cacheFile,
    });
    return { ...this.currentGraph.fingerprints, ...loaded };
  }

  /** Write `graph.json` atomically. A failed save leaves the old file and no temporary file, silently. */
  private async saveCache(graph: ProvenanceGraph): Promise<void> {
    const fs = this.workspace.platform.fs;
    const target = this.workspace.resolve(...GRAPH_FILE.split('/'));
    const text = encodeGraph(graph);
    try {
      if (this.lastSaved === text) {
        const stat = await fs.stat(target);
        if (stat !== undefined && stat.size === Buffer.byteLength(text, 'utf8')) return;
      }
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFileAtomic(target, text);
      this.lastSaved = text;
    } catch {
      // The cache is an optimisation of the next rebuild; the graph in memory is right.
    }
  }

  dispose(): void {
    this.disposed = true;
    this.announcements.dispose();
  }
}
