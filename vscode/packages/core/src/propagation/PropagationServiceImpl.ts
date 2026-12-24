import { AgentRoleResolver } from '../agents/AgentRoleResolver';
import {
  type AcadusWorkspace,
  AiRewriteServiceKey,
  type ExecutionService,
  ExecutionServiceKey,
  FingerprintServiceKey,
  type Operation,
  type PropagationService,
  ProvenanceGraphServiceKey,
  StalenessDetectorKey,
} from '../contracts';
import { VcsProvenanceServiceKey } from '../git/VcsProvenanceService';
import { LaTeXBindingParser } from '../latex/LaTeXBindingParser';
import { LaTeXPdfSyncServiceKey } from '../latex/LaTeXPdfSyncService';
import { LaTeXValuePropagator } from '../latex/LaTeXValuePropagator';
import { extensionOf, resolveRelative } from '../latex/paths';
import type { ExecutionResult } from '../model/execution';
import { executionSucceeded } from '../model/execution';
import type { ArtifactUpdate, ProposedRewrite, PropagationResult } from '../model/propagation';
import type { Binding, Fingerprint, Producer } from '../model/provenance';
import { producerRunSummary } from '../model/provenance';
import { FINGERPRINT_VERSION } from '../runformat/FingerprintService';

/** The fingerprint rules the engine writes. Kotlin: `FingerprintService.VERSION`. */

interface RewriteAttemptOutcome {
  attempted: number;
  rewrites: ProposedRewrite[];
}

function isLatexPath(file: string): boolean {
  return extensionOf(file).toLowerCase() === 'tex';
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Runs a producer and carries what it wrote into the manuscript: the generated values file, the
 * fingerprint, the graph, the staleness, and proposals for prose rewrites. Never edits the author's
 * `.tex` files (a rewrite is only proposed). Kotlin: `engine/PropagationService`.
 */
export class PropagationServiceImpl implements PropagationService {
  private pendingPdfSync: Promise<void> = Promise.resolve();

  constructor(private readonly workspace: AcadusWorkspace) {}

  /** Resolves when the PDF sync check started by the last propagation has finished. For tests. */
  settledPdfSync(): Promise<void> {
    return this.pendingPdfSync;
  }

  async regenerateProducer(
    producerId: string,
    operation: Operation,
    options: {
      target?: string | null;
      params?: Readonly<Record<string, string>>;
      seed?: number | null;
    } = {},
  ): Promise<PropagationResult> {
    const graphService = this.workspace.get(ProvenanceGraphServiceKey);
    const producer = graphService.graph().producers.find((p) => p.id === producerId);
    if (!producer) return failedResult(producerId, `Unknown producer: ${producerId}`);

    // Bindings as rendered before this run, so a changed value can be matched with the passage that
    // quoted its previous value.
    const bindingsBeforeRun: Binding[] = [...graphService.graph().bindings];

    operation.progress.report({ message: `Running ${producerRunSummary(producer)}...` });
    const execution = this.workspace.get(ExecutionServiceKey);
    const params = options.params ?? {};
    const executed = await this.run(execution, producer, operation, {
      target: options.target ?? null,
      params,
      seed: options.seed ?? null,
    });

    if (!executionSucceeded(executed)) {
      return {
        producerId,
        executed,
        updatedArtifacts: [],
        proposedRewrites: [],
        rewriteAttempts: 0,
      };
    }

    const fingerprints = this.workspace.get(FingerprintServiceKey);
    fingerprints.invalidateCache();

    const updatedArtifacts: ArtifactUpdate[] = [];
    // Old to new rendered text of value artifacts that changed and had a rendered text before.
    const changedValues = new Map<string, [string, string]>();
    // The current value of every value artifact of this producer, changed or not, so a rewrite can
    // describe the sibling values in the same passage.
    const currentValues = new Map<string, string>();

    for (const artifact of producer.artifacts) {
      const oldHash =
        graphService.graph().fingerprints[producerId]?.outputsHash[artifact.id] ?? null;
      const newHash = await fingerprints.outputHash(artifact);
      const changed = oldHash !== newHash;
      updatedArtifacts.push({ artifactId: artifact.id, oldHash, newHash, changed });

      if (artifact.kind === 'value') {
        const newValue = await fingerprints.extractFormattedValue(artifact);
        if (newValue !== undefined) {
          currentValues.set(artifact.id, newValue);
          if (changed) {
            const oldRendered = bindingsBeforeRun.find(
              (b) => b.artifactId === artifact.id,
            )?.renderedText;
            if (oldRendered !== null && oldRendered !== undefined && oldRendered !== newValue) {
              changedValues.set(artifact.id, [oldRendered, newValue]);
            }
          }
        }
      }
    }

    const rewriteOutcome: RewriteAttemptOutcome =
      changedValues.size === 0 || !(await this.rewritesParagraphs())
        ? { attempted: 0, rewrites: [] }
        : await this.rewritesForChangedValues(
            bindingsBeforeRun,
            changedValues,
            currentValues,
            operation,
          );

    if (this.hasLatexBindings()) await this.writeValuesFile();

    await this.recordFingerprint(producer, updatedArtifacts);
    await this.rebuildAndRecompute();

    // Delegate the PDF sync (notify or compile) to the PDF sync service. Optional: never fail the
    // propagation over it, and never wait for a compile.
    if (this.hasLatexBindings()) {
      this.pendingPdfSync = this.workspace
        .get(LaTeXPdfSyncServiceKey)
        .onValuesWritten()
        .catch((error: unknown) => {
          this.workspace.platform.log.warn(
            `PDF sync after propagation failed: ${errorText(error)}`,
          );
        });
    }

    return {
      producerId,
      executed,
      updatedArtifacts,
      proposedRewrites: rewriteOutcome.rewrites,
      rewriteAttempts: rewriteOutcome.attempted,
    };
  }

  /**
   * Whether the paragraphs of changed values go to the rewrite service. With a model behind it that is one call per
   * paragraph, which the person switches on. Without one, only text that repeats the old number is proposed.
   */
  private async rewritesParagraphs(): Promise<boolean> {
    if (this.workspace.platform.settings.get('acadus.ai.rewriteOnRegenerate')) return true;
    return (await new AgentRoleResolver(this.workspace).rewriteBackend()) === 'none';
  }

  private async run(
    execution: ExecutionService,
    producer: Producer,
    operation: Operation,
    request: {
      target: string | null;
      params: Readonly<Record<string, string>>;
      seed: number | null;
    },
  ): Promise<ExecutionResult> {
    const plain =
      request.target === null && Object.keys(request.params).length === 0 && request.seed === null;
    return plain
      ? await execution.runScript(producer, operation)
      : await execution.runProducer({ producer, ...request }, operation);
  }

  /**
   * Propagate values from the outputs on disk without running the script. For results that were produced
   * elsewhere (a cluster, CI) and copied into the project. Proposes no rewrites.
   */
  async propagateOnly(producerId: string, operation: Operation): Promise<PropagationResult> {
    const graphService = this.workspace.get(ProvenanceGraphServiceKey);
    const producer = graphService.graph().producers.find((p) => p.id === producerId);
    if (!producer) return failedResult(producerId, `Unknown producer: ${producerId}`);

    operation.progress.report({
      message: `Propagating from current outputs for ${producerRunSummary(producer)}...`,
    });

    const fingerprints = this.workspace.get(FingerprintServiceKey);
    fingerprints.invalidateCache();

    const updatedArtifacts: ArtifactUpdate[] = [];
    for (const artifact of producer.artifacts) {
      const oldHash =
        graphService.graph().fingerprints[producerId]?.outputsHash[artifact.id] ?? null;
      const newHash = await fingerprints.outputHash(artifact);
      updatedArtifacts.push({
        artifactId: artifact.id,
        oldHash,
        newHash,
        changed: oldHash !== newHash,
      });
    }

    if (this.hasLatexBindings()) await this.writeValuesFile();

    await this.recordFingerprint(producer, updatedArtifacts);
    await this.rebuildAndRecompute();

    // The result of a run that did not run: exit code 0 and empty streams.
    return {
      producerId,
      executed: { exitCode: 0, stdout: '', stderr: '', durationMs: 0 },
      updatedArtifacts,
      proposedRewrites: [],
      rewriteAttempts: 0,
    };
  }

  /**
   * Regenerate every stale producer: the producers of the stale artifacts and everything downstream of
   * them, in dependency order. A producer that was not stale at the start and is not stale by a live check
   * is skipped (an upstream run that left a byte-identical output does not trigger a rerun). A producer
   * downstream of a failed or not-run producer is reported as not run. A cancelled run ends the loop.
   */
  async regenerateAllStale(
    operation: Operation,
    options: { target?: string | null } = {},
  ): Promise<PropagationResult[]> {
    const graphService = this.workspace.get(ProvenanceGraphServiceKey);
    const detector = this.workspace.get(StalenessDetectorKey);

    const initialStale = await detector.allStale();
    const initialStaleProducerIds = new Set<string>();
    for (const status of initialStale) {
      const producer = graphService.producerForArtifact(status.artifactId);
      if (producer) initialStaleProducerIds.add(producer.id);
    }

    // Expand to all downstream producers, then sort in dependency order.
    const downstream = downstreamProducers(graphService.graph().producers);
    const orderedIds = graphService.topologicalOrder(
      expandDownstream(initialStaleProducerIds, downstream),
    );

    const results: PropagationResult[] = [];
    // Producer id to the upstream producer whose failure means it must not run on stale inputs.
    const blockedBy = new Map<string, string>();
    for (const producerId of orderedIds) {
      if (operation.token.isCancellationRequested) break;

      // A live check, so a downstream producer whose inputs turned out byte-identical after an upstream
      // run is skipped instead of run again.
      const producer = graphService.graph().producers.find((p) => p.id === producerId);
      let isLiveStale = false;
      for (const artifact of producer?.artifacts ?? []) {
        if ((await detector.statusFor(artifact.id, true)).reason !== 'NONE') {
          isLiveStale = true;
          break;
        }
      }
      if (!initialStaleProducerIds.has(producerId) && !isLiveStale) continue;

      const upstream = blockedBy.get(producerId);
      if (upstream !== undefined) {
        results.push(
          notRunResult(
            producerId,
            `Not run because upstream producer '${upstream}' did not finish.`,
          ),
        );
        for (const dependent of downstream.get(producerId) ?? []) {
          if (!blockedBy.has(dependent)) blockedBy.set(dependent, upstream);
        }
        continue;
      }

      const result = await this.regenerateProducer(producerId, operation, {
        target: options.target ?? null,
      });
      results.push(result);
      if (result.executed.cancelled) break;
      if (!executionSucceeded(result.executed)) {
        for (const dependent of downstream.get(producerId) ?? []) {
          if (!blockedBy.has(dependent)) blockedBy.set(dependent, producerId);
        }
      }
    }
    return results;
  }

  /**
   * Write the generated values file from whatever artifact outputs already exist on disk, without running
   * a producer. Called before a compile, so a project whose scripts already produced outputs, but where
   * propagation never ran, still gets its `\acadusvalue{...}` references resolved. Does nothing when there
   * are no LaTeX bindings or the file exists.
   */
  async ensureValuesFileWritten(): Promise<void> {
    if (!this.hasLatexBindings()) return;
    const file = new LaTeXValuePropagator(this.workspace).generatedValuesFile();
    if (file === undefined) return;
    if ((await this.workspace.platform.fs.stat(file).catch(() => undefined)) !== undefined) return;
    await this.writeValuesFile();
  }

  private async writeValuesFile(): Promise<void> {
    const fingerprints = this.workspace.get(FingerprintServiceKey);
    const producers = this.workspace.get(ProvenanceGraphServiceKey).graph().producers;
    await new LaTeXValuePropagator(this.workspace).writeGeneratedValuesFile(producers, (artifact) =>
      fingerprints.extractFormattedValue(artifact),
    );
  }

  private async recordFingerprint(
    producer: Producer,
    updated: readonly ArtifactUpdate[],
  ): Promise<void> {
    const fingerprints = this.workspace.get(FingerprintServiceKey);
    const outputsHash: Record<string, string> = {};
    for (const update of updated) outputsHash[update.artifactId] = update.newHash;
    const fingerprint: Fingerprint = {
      producerId: producer.id,
      inputsHash: await fingerprints.inputsHash(producer),
      outputsHash,
      producedAtCommit: await this.workspace.get(VcsProvenanceServiceKey).currentCommit(),
      producedAtIso: new Date(this.workspace.platform.clock.now()).toISOString(),
      producedDirty: await this.workspace.get(VcsProvenanceServiceKey).isDirty(),
      fingerprintVersion: FINGERPRINT_VERSION,
    };
    await this.workspace.get(ProvenanceGraphServiceKey).updateFingerprint(producer.id, fingerprint);
  }

  /** Rebuild the graph, refresh staleness so `allStale()` reflects the new fingerprint, and announce it. */
  private async rebuildAndRecompute(): Promise<void> {
    await this.workspace.get(ProvenanceGraphServiceKey).rebuild();
    await this.workspace.get(StalenessDetectorKey).recomputeAll();
    this.workspace.platform.events.emit('propagationCompleted');
  }

  private hasLatexBindings(): boolean {
    return this.workspace
      .get(ProvenanceGraphServiceKey)
      .graph()
      .bindings.some((binding) => isLatexPath(binding.manuscriptPath));
  }

  /**
   * For each pre-run binding of a changed value artifact, asks the AI rewrite service to reword the
   * paragraph around it (the value stays behind the `\acadusvalue{}` macro; only the prose around it can
   * drift). `changedValues` carries old to new per changed artifact id; `currentValues` the current value
   * of every value artifact of the producer, changed or not, so a sibling value in the same paragraph is
   * described to the model instead of left out: a relational claim cannot be judged from one value alone.
   * Two changed artifacts can share a paragraph; it is proposed once.
   */
  private async rewritesForChangedValues(
    bindingsBeforeRun: readonly Binding[],
    changedValues: ReadonlyMap<string, readonly [string, string]>,
    currentValues: ReadonlyMap<string, string>,
    operation: Operation,
  ): Promise<RewriteAttemptOutcome> {
    const { fs, log } = this.workspace.platform;
    const parser = new LaTeXBindingParser(this.workspace);
    const rewriteService = this.workspace.get(AiRewriteServiceKey);
    const seenSpans = new Set<string>();
    const rewrites: ProposedRewrite[] = [];
    let attempted = 0;

    for (const [artifactId, [oldValue, newValue]] of changedValues) {
      for (const binding of bindingsBeforeRun) {
        if (binding.artifactId !== artifactId || binding.kind !== 'value') continue;
        if (!isLatexPath(binding.manuscriptPath)) continue; // format support is LaTeX only

        const file = resolveRelative(this.workspace.root, binding.manuscriptPath);
        if (file === undefined || (await fs.stat(file).catch(() => undefined)) === undefined)
          continue;
        const paragraph = await parser.paragraphAround(file, binding);
        if (!paragraph) continue;

        const spanKey = `${binding.manuscriptPath}\u0000${paragraph.startOffset}`;
        if (seenSpans.has(spanKey)) continue;
        seenSpans.add(spanKey);

        const context: string[] = [];
        for (const id of parser.valueMacroIdsIn(paragraph.text)) {
          if (id === artifactId) continue;
          const changed = changedValues.get(id);
          if (changed) context.push(`- ${id}: was ${changed[0]}, now ${changed[1]}`);
          else if (currentValues.has(id))
            context.push(`- ${id}: ${currentValues.get(id)} (unchanged)`);
        }

        // The producer already ran: stop asking the model once the caller cancelled, and finish the rest.
        if (operation.token.isCancellationRequested) return { attempted, rewrites };
        attempted++;
        const request = {
          sentence: paragraph.text,
          oldValue,
          newValue,
          isLaTeX: true,
          ...(context.length > 0 ? { valueContext: context.join('\n') } : {}),
        };
        let rewritten: string;
        try {
          rewritten = await rewriteService.proposeRewrite(request);
        } catch (error) {
          log.warn(`Rewrite proposal for ${binding.manuscriptPath} failed: ${errorText(error)}`);
          continue;
        }
        if (rewritten === paragraph.text) continue; // no wording change for the user to approve

        rewrites.push({
          binding,
          originalSentence: paragraph.text,
          proposedSentence: rewritten,
          manuscriptPath: binding.manuscriptPath,
          sentenceStartOffset: paragraph.startOffset,
          sentenceEndOffset: paragraph.endOffset,
        });
      }
    }
    return { attempted, rewrites };
  }
}

/** Producer id to the ids of the producers that read one of its artifacts. Kotlin: `producerDag`. */
function downstreamProducers(producers: readonly Producer[]): Map<string, Set<string>> {
  const artifactToProducer = new Map<string, string>();
  for (const producer of producers) {
    for (const artifact of producer.artifacts) artifactToProducer.set(artifact.path, producer.id);
  }
  const dag = new Map<string, Set<string>>();
  for (const producer of producers) {
    if (!dag.has(producer.id)) dag.set(producer.id, new Set());
    for (const input of producer.inputs) {
      const upstream = artifactToProducer.get(input);
      if (upstream !== undefined && upstream !== producer.id) {
        const set = dag.get(upstream) ?? new Set<string>();
        set.add(producer.id);
        dag.set(upstream, set);
      }
    }
  }
  return dag;
}

/** `ids` and every producer reachable from them. */
function expandDownstream(
  ids: ReadonlySet<string>,
  downstream: ReadonlyMap<string, ReadonlySet<string>>,
): Set<string> {
  const expanded = new Set<string>();
  const queue = [...ids];
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    if (expanded.has(id)) continue;
    expanded.add(id);
    queue.push(...(downstream.get(id) ?? []));
  }
  return expanded;
}

function failedResult(producerId: string, error: string): PropagationResult {
  return {
    producerId,
    executed: { exitCode: 1, stdout: '', stderr: error, durationMs: 0 },
    updatedArtifacts: [],
    proposedRewrites: [],
    rewriteAttempts: 0,
  };
}

function notRunResult(producerId: string, reason: string): PropagationResult {
  return {
    producerId,
    executed: { exitCode: 1, stdout: '', stderr: reason, durationMs: 0 },
    updatedArtifacts: [],
    proposedRewrites: [],
    rewriteAttempts: 0,
    notRunReason: reason,
  };
}
