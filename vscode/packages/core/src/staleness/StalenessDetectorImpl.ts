import type { AcadusWorkspace } from '../contracts/workspace';
import {
  FingerprintServiceKey,
  type FingerprintService,
  type ProvenanceGraphService,
  ProvenanceGraphServiceKey,
  type StalenessDetector,
} from '../contracts/services';
import type { Fingerprint, Producer, StaleStatus } from '../model/provenance';
import { kotlinTrim } from '../manifest/kotlinText';
import { runInPass, supportsFingerprintVersion } from './fingerprintCapabilities';

/** What one pass keeps so artifacts of one producer do not repeat its work. */
interface Pass {
  /** The verdict of `inputsHashMatches` for each producer, computed at most once per pass. */
  inputsMatch: Map<string, Promise<boolean>>;
}

/**
 * Central staleness detector. Kotlin: `engine/StalenessDetector.kt`.
 *
 * Read paths and their cost:
 *
 * - `statusFor(id)` returns the snapshot entry when there is one, else computes live; `statusFor(id, true)`
 *   always computes live (regeneration loops, Explain Freshness).
 * - `allStale()` computes every artifact and replaces the snapshot.
 * - `lastKnownStale()` returns the snapshot without computing anything; the only one for code that must not
 *   wait.
 * - `recomputeAfterChange(paths)` recomputes only the artifacts of the producers the paths affect and merges
 *   them into the snapshot. For paths no producer reads this is a few map lookups.
 *
 * Every computation runs as one pass (`FingerprintService.inPass` when the service has it), which shares one
 * project walk, and the inputs hash of a producer is checked once per pass however many artifacts it has.
 * File hashes are kept between passes by the fingerprint service.
 *
 * Passes can overlap (a burst of events). A pass that started before a newer one never overwrites the newer
 * pass's result, and a snapshot entry dropped because a fingerprint changed is not put back by a pass that
 * started before the change.
 */
export class StalenessDetectorImpl implements StalenessDetector {
  private snapshot = new Map<string, StaleStatus>();
  /** The pass that produced each snapshot entry. */
  private readonly entryPass = new Map<string, number>();
  /** Passes that started at or before this number may not write the artifact (a fingerprint changed since). */
  private readonly floor = new Map<string, number>();
  private passCounter = 0;

  constructor(private readonly workspace: AcadusWorkspace) {}

  private get graph(): ProvenanceGraphService {
    return this.workspace.get(ProvenanceGraphServiceKey);
  }

  private get fingerprints(): FingerprintService {
    return this.workspace.get(FingerprintServiceKey);
  }

  async statusFor(artifactId: string, fresh = false): Promise<StaleStatus> {
    if (!fresh) {
      const cached = this.snapshot.get(artifactId);
      if (cached) return cached;
    }
    return this.inPass(async (pass) => this.computeStatus(artifactId, pass));
  }

  async allStale(): Promise<StaleStatus[]> {
    const all = await this.computeAndSnapshot();
    return all.filter((status) => status.reason !== 'NONE');
  }

  async recomputeAll(): Promise<void> {
    await this.computeAndSnapshot();
  }

  lastKnownStale(): StaleStatus[] {
    return [...this.snapshot.values()].filter((status) => status.reason !== 'NONE');
  }

  invalidateSnapshotForProducer(producerId: string): void {
    const producer = this.graph.graph().producers.find((p) => p.id === producerId);
    if (!producer) return;
    const next = new Map(this.snapshot);
    for (const artifact of producer.artifacts) {
      next.delete(artifact.id);
      this.entryPass.delete(artifact.id);
      this.floor.set(artifact.id, this.passCounter);
    }
    this.snapshot = next;
  }

  async recomputeAfterChange(changedPaths: ReadonlySet<string>): Promise<StaleStatus[]> {
    const graph = this.graph;
    const affected = new Set<string>();
    for (const changed of changedPaths)
      for (const id of graph.affectedBy(changed)) affected.add(id);
    if (affected.size === 0) return [];

    const seq = this.startPass();
    const updated = await this.inPass(async (pass) => {
      const out: StaleStatus[] = [];
      for (const producerId of affected) {
        const producer = graph.graph().producers.find((p) => p.id === producerId);
        if (!producer) continue;
        for (const artifact of producer.artifacts) {
          out.push(await this.computeStatus(artifact.id, pass));
        }
      }
      return out;
    });

    this.commit(updated, seq, false);
    this.workspace.platform.events.emit('stalenessUpdated', { statuses: this.lastKnownStale() });
    return updated;
  }

  // --- Internals ---

  private startPass(): number {
    return ++this.passCounter;
  }

  private async inPass<T>(work: (pass: Pass) => Promise<T>): Promise<T> {
    const pass: Pass = { inputsMatch: new Map() };
    return runInPass(this.fingerprints, () => work(pass));
  }

  private async computeAndSnapshot(): Promise<StaleStatus[]> {
    const graph = this.graph;
    const seq = this.startPass();
    const all = await this.inPass(async (pass) => {
      const out: StaleStatus[] = [];
      for (const producer of graph.graph().producers) {
        for (const artifact of producer.artifacts)
          out.push(await this.computeStatus(artifact.id, pass));
      }
      return out;
    });
    this.commit(all, seq, true);
    return all;
  }

  /** Put `statuses` into the snapshot unless a newer pass or a fingerprint change got there first. */
  private commit(statuses: readonly StaleStatus[], seq: number, replaceAll: boolean): void {
    const next = replaceAll ? new Map<string, StaleStatus>() : new Map(this.snapshot);
    if (replaceAll) {
      // Entries of artifacts this pass did not compute stay only where a newer pass wrote them.
      for (const [id, status] of this.snapshot) {
        if ((this.entryPass.get(id) ?? 0) > seq) next.set(id, status);
      }
    }
    for (const status of statuses) {
      const id = status.artifactId;
      if (seq <= (this.floor.get(id) ?? 0)) continue;
      if ((this.entryPass.get(id) ?? 0) > seq) continue;
      next.set(id, status);
      this.entryPass.set(id, seq);
    }
    if (replaceAll) {
      for (const id of [...this.entryPass.keys()]) if (!next.has(id)) this.entryPass.delete(id);
    }
    this.snapshot = next;
  }

  /** Whether `producer`'s fingerprint still matches its inputs, once per pass. */
  private inputsMatch(pass: Pass, producer: Producer, fingerprint: Fingerprint): Promise<boolean> {
    let verdict = pass.inputsMatch.get(producer.id);
    if (verdict === undefined) {
      verdict = this.fingerprints.inputsHashMatches(producer, fingerprint);
      pass.inputsMatch.set(producer.id, verdict);
    }
    return verdict;
  }

  /** The first matching reason, in the order of PRV-31. */
  private async computeStatus(artifactId: string, pass: Pass): Promise<StaleStatus> {
    const graph = this.graph;
    const producer = graph.producerForArtifact(artifactId);
    if (!producer) return { artifactId, reason: 'NEVER_PRODUCED' };
    const artifact = producer.artifacts.find((a) => a.id === artifactId);
    if (!artifact) return { artifactId, reason: 'NEVER_PRODUCED' };
    const fingerprint = graph.graph().fingerprints[producer.id];
    if (!fingerprint) return { artifactId, reason: 'NEVER_PRODUCED' };

    const output = await this.workspace.platform.fs.stat(this.workspace.resolve(artifact.path));
    if (output === undefined) return { artifactId, reason: 'OUTPUT_MISSING' };

    // A fingerprint is checked under the rules that recorded it (version 1 until the producer next runs),
    // never compared with a hash of another version, so an upgrade marks nothing stale. A version this
    // build does not know cannot be checked at all.
    const fingerprints = this.fingerprints;
    if (!supportsFingerprintVersion(fingerprints, fingerprint.fingerprintVersion)) {
      return { artifactId, reason: 'FINGERPRINT_VERSION' };
    }
    if (!(await this.inputsMatch(pass, producer, fingerprint))) {
      return { artifactId, reason: 'INPUT_CHANGED' };
    }

    // OUTPUT_DRIFTED: inputs unchanged but the output changed (an outside run, nondeterminism). An
    // artifact without a recorded hash is not checked.
    const recorded = fingerprint.outputsHash[artifactId];
    if (recorded !== undefined && (await fingerprints.outputHash(artifact)) !== recorded) {
      return { artifactId, reason: 'OUTPUT_DRIFTED' };
    }

    if (
      artifact.kind === 'value' &&
      artifact.selector !== null &&
      artifact.selector !== undefined
    ) {
      const rendered = graph
        .bindingsForArtifact(artifactId)
        .filter((binding) => binding.renderedText !== null && binding.renderedText !== undefined);
      if (rendered.length > 0) {
        const currentValue = await fingerprints.extractFormattedValue(artifact);
        if (currentValue !== undefined) {
          // Trim before comparing, to avoid spurious mismatches.
          for (const binding of rendered) {
            if (kotlinTrim(binding.renderedText as string) !== kotlinTrim(currentValue)) {
              return { artifactId, reason: 'VALUE_MISMATCH' };
            }
          }
        }
      }
    }
    return { artifactId, reason: 'NONE' };
  }
}
