import {
  type AcadusWorkspace,
  AiRewriteServiceKey,
  type AiRewriteService,
  type ExecutionService,
  ExecutionServiceKey,
  type FingerprintService,
  FingerprintServiceKey,
  type Operation,
  type ProducerRunner,
  type ProvenanceGraphService,
  ProvenanceGraphServiceKey,
  type RunRequest,
  type ServiceRegistration,
  type StalenessDetector,
  StalenessDetectorKey,
} from '../../src/contracts';
import { LaTeXBindingParser } from '../../src/latex';
import type { ExecutionResult } from '../../src/model/execution';
import type {
  ArtifactDecl,
  Binding,
  Fingerprint,
  Producer,
  ProvenanceGraph,
  StaleReason,
  StaleStatus,
} from '../../src/model/provenance';
import type { ManifestProblem } from '../../src/model/problems';
import { sha256Hash } from '../../src/node';
import {
  type VcsProvenanceService,
  VcsProvenanceServiceKey,
} from '../../src/git/VcsProvenanceService';
import { latexWorkspace, type LatexTestWorkspace } from '../latex/helpers';
import { registerGroundingServices } from '../../src/grounding';
import { registerPropagationServices, PropagationServiceImpl } from '../../src/propagation';

export function producer(
  id: string,
  script: string,
  artifacts: ArtifactDecl[],
  inputs: string[] = [],
): Producer {
  return { id, script, interpreter: 'project', inputs, artifacts, args: [], env: {}, tests: [] };
}

export const valueArtifact = (
  id: string,
  file: string,
  selector: string,
  format?: string,
): ArtifactDecl => ({
  id,
  kind: 'value',
  path: file,
  selector,
  format: format ?? null,
});
export const figureArtifact = (id: string, file: string): ArtifactDecl => ({
  id,
  kind: 'figure',
  path: file,
});

/** The part of FingerprintService that the tests need: sha256 file hashes and a tiny value formatter. */
export class FakeFingerprints implements FingerprintService {
  cacheInvalidations = 0;
  constructor(private readonly workspace: AcadusWorkspace) {}

  private async read(file: string): Promise<Uint8Array | undefined> {
    return await this.workspace.platform.fs
      .readFile(this.workspace.resolve(file))
      .catch(() => undefined);
  }

  async inputsHash(producer: Producer): Promise<string> {
    const parts: string[] = [producer.id];
    for (const input of producer.inputs) {
      const bytes = await this.read(input);
      parts.push(bytes === undefined ? `${input}:missing` : `${input}:${sha256Hash(bytes)}`);
    }
    return sha256Hash(parts.join('\n'));
  }

  async inputsHashMatches(producer: Producer, fingerprint: Fingerprint): Promise<boolean> {
    return (await this.inputsHash(producer)) === fingerprint.inputsHash;
  }

  async outputHash(artifact: ArtifactDecl): Promise<string> {
    if (artifact.kind === 'value') {
      const value = await this.extractFormattedValue(artifact);
      return sha256Hash(value ?? 'no value');
    }
    const bytes = await this.read(artifact.path);
    return bytes === undefined ? sha256Hash('missing') : sha256Hash(bytes);
  }

  async extractFormattedValue(artifact: ArtifactDecl): Promise<string | undefined> {
    const raw = await this.numberOf(artifact);
    if (raw === undefined) return undefined;
    const format = artifact.format ?? '';
    const percent = /^\.(\d+)%$/.exec(format);
    if (percent) return `${(raw * 100).toFixed(Number(percent[1]))}%`;
    const fixed = /^\.(\d+)f$/.exec(format);
    if (fixed) return raw.toFixed(Number(fixed[1]));
    return String(raw);
  }

  async extractRawValue(artifact: ArtifactDecl): Promise<string | undefined> {
    const raw = await this.numberOf(artifact);
    return raw === undefined ? undefined : String(raw);
  }

  private async numberOf(artifact: ArtifactDecl): Promise<number | undefined> {
    const bytes = await this.read(artifact.path);
    if (bytes === undefined || artifact.selector === null || artifact.selector === undefined)
      return undefined;
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return undefined;
    }
    const key = artifact.selector.replace(/^\$\./, '');
    const raw = (json as Record<string, unknown>)[key];
    return typeof raw === 'number' ? raw : undefined;
  }

  invalidateCache(): void {
    this.cacheInvalidations++;
  }
}

/** A graph service over given producers; bindings come from the real LaTeX binding parser. */
export class FakeGraph implements ProvenanceGraphService {
  private current: ProvenanceGraph;
  rebuilds = 0;
  readonly fingerprintWrites: string[] = [];

  constructor(
    private readonly workspace: AcadusWorkspace,
    producers: Producer[],
  ) {
    this.current = { producers, bindings: [], fingerprints: {} };
  }

  graph(): ProvenanceGraph {
    return this.current;
  }
  problems(): readonly ManifestProblem[] {
    return [];
  }

  async rebuild(): Promise<ProvenanceGraph> {
    this.rebuilds++;
    const parsed = await new LaTeXBindingParser(this.workspace).parseAll();
    this.current = {
      producers: this.current.producers,
      bindings: parsed.bindings,
      fingerprints: this.current.fingerprints,
    };
    this.workspace.platform.events.emit('graphRebuilt');
    return this.current;
  }

  producerForArtifact(artifactId: string): Producer | undefined {
    return this.current.producers.find((p) => p.artifacts.some((a) => a.id === artifactId));
  }
  artifactDecl(artifactId: string): ArtifactDecl | undefined {
    return this.current.producers.flatMap((p) => p.artifacts).find((a) => a.id === artifactId);
  }
  bindingsForArtifact(artifactId: string): Binding[] {
    return this.current.bindings.filter((b) => b.artifactId === artifactId);
  }
  dependentsOf(changedPath: string): Set<string> {
    return new Set(
      this.current.producers.filter((p) => p.inputs.includes(changedPath)).map((p) => p.id),
    );
  }
  affectedBy(changedPath: string): Set<string> {
    return new Set([
      ...this.dependentsOf(changedPath),
      ...this.current.producers
        .filter((p) => p.artifacts.some((a) => a.path === changedPath))
        .map((p) => p.id),
    ]);
  }

  /** Producer id to downstream ids, as in Kotlin. */
  producerDag(): Map<string, Set<string>> {
    const owner = new Map<string, string>();
    for (const p of this.current.producers) for (const a of p.artifacts) owner.set(a.path, p.id);
    const dag = new Map<string, Set<string>>();
    for (const p of this.current.producers) {
      if (!dag.has(p.id)) dag.set(p.id, new Set());
      for (const input of p.inputs) {
        const upstream = owner.get(input);
        if (upstream !== undefined && upstream !== p.id) {
          const set = dag.get(upstream) ?? new Set<string>();
          set.add(p.id);
          dag.set(upstream, set);
        }
      }
    }
    return dag;
  }

  /** The ids and everything downstream, upstream first; ties in declaration order. */
  topologicalOrder(ids: ReadonlySet<string>): string[] {
    const dag = this.producerDag();
    const expanded = new Set<string>();
    const queue = [...ids];
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      if (expanded.has(id)) continue;
      expanded.add(id);
      queue.push(...(dag.get(id) ?? []));
    }
    const declared = this.current.producers.map((p) => p.id).filter((id) => expanded.has(id));
    const indegree = new Map(declared.map((id) => [id, 0]));
    for (const id of declared)
      for (const next of dag.get(id) ?? [])
        if (indegree.has(next)) indegree.set(next, (indegree.get(next) ?? 0) + 1);
    const order: string[] = [];
    const ready = declared.filter((id) => indegree.get(id) === 0);
    while (ready.length > 0) {
      const id = ready.shift() as string;
      order.push(id);
      for (const next of [...(dag.get(id) ?? [])].filter((n) => indegree.has(n))) {
        indegree.set(next, (indegree.get(next) ?? 0) - 1);
        if (indegree.get(next) === 0) ready.push(next);
      }
    }
    return [...order, ...declared.filter((id) => !order.includes(id))];
  }

  async updateFingerprint(producerId: string, fingerprint: Fingerprint): Promise<void> {
    this.fingerprintWrites.push(producerId);
    this.current = {
      ...this.current,
      fingerprints: { ...this.current.fingerprints, [producerId]: fingerprint },
    };
  }
}

/** Staleness by comparing the recorded fingerprint with the files, as the real detector does in outline. */
export class FakeStaleness implements StalenessDetector {
  private last: StaleStatus[] = [];
  recomputes = 0;
  constructor(private readonly workspace: AcadusWorkspace) {}

  async statusFor(artifactId: string): Promise<StaleStatus> {
    const graph = this.workspace.get(ProvenanceGraphServiceKey);
    const fingerprints = this.workspace.get(FingerprintServiceKey);
    const producer = graph.producerForArtifact(artifactId);
    const artifact = graph.artifactDecl(artifactId);
    let reason: StaleReason = 'NONE';
    if (producer && artifact) {
      const fp = graph.graph().fingerprints[producer.id];
      if (!fp) reason = 'NEVER_PRODUCED';
      else if (!(await fingerprints.inputsHashMatches(producer, fp))) reason = 'INPUT_CHANGED';
      else if (
        (await this.workspace.platform.fs.stat(this.workspace.resolve(artifact.path))) === undefined
      )
        reason = 'OUTPUT_MISSING';
      else if ((await fingerprints.outputHash(artifact)) !== fp.outputsHash[artifactId])
        reason = 'OUTPUT_DRIFTED';
    }
    return { artifactId, reason };
  }

  async allStale(): Promise<StaleStatus[]> {
    const ids = this.workspace
      .get(ProvenanceGraphServiceKey)
      .graph()
      .producers.flatMap((p) => p.artifacts.map((a) => a.id));
    const statuses: StaleStatus[] = [];
    for (const id of ids) statuses.push(await this.statusFor(id));
    return statuses.filter((s) => s.reason !== 'NONE');
  }

  async recomputeAll(): Promise<void> {
    this.recomputes++;
    this.last = await this.allStale();
  }
  lastKnownStale(): StaleStatus[] {
    return this.last;
  }
  invalidateSnapshotForProducer(): void {}
  async recomputeAfterChange(): Promise<StaleStatus[]> {
    await this.recomputeAll();
    return this.last;
  }
}

export type Handler = (
  producer: Producer,
  operation: Operation,
  request?: RunRequest,
) => ExecutionResult | Promise<ExecutionResult>;

export class FakeExecution implements ExecutionService {
  readonly ran: string[] = [];
  readonly requests: RunRequest[] = [];
  readonly scriptRuns: string[] = [];
  handler: Handler = () => ({ exitCode: 0, stdout: '', stderr: '', durationMs: 1 });

  runnerKind(): 'acadus-exp' | 'built-in' {
    return 'built-in';
  }
  runner(): ProducerRunner {
    return { id: 'fake', run: (request, operation) => this.runProducer(request, operation) };
  }
  async runScript(producer: Producer, operation: Operation): Promise<ExecutionResult> {
    this.ran.push(producer.id);
    this.scriptRuns.push(producer.id);
    return await this.handler(producer, operation);
  }
  async runProducer(request: RunRequest, operation: Operation): Promise<ExecutionResult> {
    this.ran.push(request.producer.id);
    this.requests.push(request);
    return await this.handler(request.producer, operation, request);
  }
}

export interface RewriteRequestSeen {
  sentence: string;
  oldValue: string;
  newValue: string;
  isLaTeX?: boolean;
  valueContext?: string;
}

export class FakeRewrite implements AiRewriteService {
  readonly requests: RewriteRequestSeen[] = [];
  handler: (request: RewriteRequestSeen) => string | Promise<string> = (r) => r.sentence;
  proposeRewrite(request: RewriteRequestSeen): Promise<string> {
    this.requests.push(request);
    return Promise.resolve(this.handler(request));
  }
  isAvailable(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

export class FakeVcs implements VcsProvenanceService {
  commit: string | null = 'abc1234';
  dirty = false;
  currentCommit(): Promise<string | null> {
    return Promise.resolve(this.commit);
  }
  isDirty(): Promise<boolean> {
    return Promise.resolve(this.dirty);
  }
}

export interface PropagationFixture extends LatexTestWorkspace {
  graph: FakeGraph;
  fingerprints: FakeFingerprints;
  staleness: FakeStaleness;
  execution: FakeExecution;
  rewrite: FakeRewrite;
  vcs: FakeVcs;
  propagation: PropagationServiceImpl;
  /** Write a file in the project, as a producer does. */
  write(relative: string, text: string): Promise<void>;
  read(relative: string): Promise<string>;
}

/** A project with the given files and producers, the real LaTeX services and fake collaborators. */
export function propagationFixture(
  files: Record<string, string>,
  producers: Producer[],
  setup: (fixture: PropagationFixture) => void = () => undefined,
): PropagationFixture {
  const holder: Partial<PropagationFixture> = {};
  const vcs = new FakeVcs();
  const fakes: ServiceRegistration = (registry) => {
    registry.register(
      FingerprintServiceKey,
      (ws) => (holder.fingerprints = new FakeFingerprints(ws)),
    );
    registry.register(
      ProvenanceGraphServiceKey,
      (ws) => (holder.graph = new FakeGraph(ws, producers)),
    );
    registry.register(StalenessDetectorKey, (ws) => (holder.staleness = new FakeStaleness(ws)));
    registry.register(ExecutionServiceKey, () => (holder.execution = new FakeExecution()));
    registry.register(AiRewriteServiceKey, () => (holder.rewrite = new FakeRewrite()));
    registry.register(VcsProvenanceServiceKey, () => vcs);
  };
  const ctx = latexWorkspace(files, {
    registrations: [registerGroundingServices, registerPropagationServices, fakes],
  });
  ctx.workspace.get(ExecutionServiceKey);
  ctx.workspace.get(AiRewriteServiceKey);
  const fixture = {
    ...ctx,
    graph: ctx.workspace.get(ProvenanceGraphServiceKey) as FakeGraph,
    fingerprints: ctx.workspace.get(FingerprintServiceKey) as FakeFingerprints,
    staleness: ctx.workspace.get(StalenessDetectorKey) as FakeStaleness,
    execution: ctx.workspace.get(ExecutionServiceKey) as FakeExecution,
    rewrite: ctx.workspace.get(AiRewriteServiceKey) as FakeRewrite,
    vcs,
    propagation: new PropagationServiceImpl(ctx.workspace),
    write: (relative: string, text: string) => ctx.platform.fs.writeFile(ctx.abs(relative), text),
    read: (relative: string) => ctx.platform.fs.readText(ctx.abs(relative)),
  };
  setup(fixture);
  return fixture;
}
