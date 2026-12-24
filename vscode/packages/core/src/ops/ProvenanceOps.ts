import path from 'node:path';
import {
  FingerprintServiceKey,
  ProvenanceGraphServiceKey,
  StalenessDetectorKey,
} from '../contracts/services';
import type { AcadusWorkspace } from '../contracts/workspace';
import { RunRecordStoreKey } from '../records/RunRecordStore';
import { parseRunRecord } from '../records/RunRecords';
import { ClaimGroundingServiceKey } from '../grounding/ClaimGroundingService';
import { isGlobInput } from '../graph/glob';
import { KnowledgeBaseServiceKey } from '../kb/KnowledgeBaseService';
import { LaTeXPdfSyncServiceKey } from '../latex/LaTeXPdfSyncService';
import { LaTeXProjectServiceKey } from '../latex/LaTeXProjectService';
import { AcadusProjectDetector } from '../manifest/AcadusProjectDetector';
import type { ArtifactDecl, Binding, Fingerprint } from '../model/provenance';
import { producerRunKind, producerRunSummary } from '../model/provenance';
import { isFinishedRecord } from '../model/runRecord';
import { FileSystemTree } from '../node/FileSystemTree';
import { OverleafSyncServiceKey } from '../overleaf/OverleafSyncService';
import {
  checkFingerprint,
  CURRENT_FINGERPRINT_VERSION,
  currentInputsHashFor,
  fingerprintServiceOf,
  supportsFingerprintVersion,
} from '../staleness/fingerprintCapabilities';
import { bindingSnippet, staleReasonWireName } from '../staleness/messages';
import { ProjectScaffolderKey } from '../scaffold/ProjectScaffolder';
import { type McpSession, McpSessionKey } from './McpSession';
import { type RuleCounts, TextRulesOps } from './TextRulesOps';
import { lineOf, relativize, requireAcadusProject, tail, toolError } from './support';

/** Kotlin: `OnboardingStatus`. */
export interface OnboardingStatus {
  initialized: boolean;
  producerRegistered: boolean;
  valueBound: boolean;
  regenerated: boolean;
  rewriteApproved: boolean;
  pdfCompiled: boolean;
}

/** Kotlin: `StaleArtifactInfo`. */
export interface StaleArtifactInfo {
  artifactId: string;
  producerId: string | null;
  reason: string;
}

/** Kotlin: `KnowledgeBaseSummary`. */
export interface KnowledgeBaseSummary {
  path: string;
  papers: number;
  openProposals: number;
  agentsConnected: boolean;
}

/** Kotlin: `AcadusStatus`. */
export interface AcadusStatus {
  acadusEnabled: boolean;
  projectDir: string;
  manifestPath: string;
  manuscriptRoot: string;
  rootDocument: string | null;
  paperTemplate: string;
  producerCount: number;
  artifactCount: number;
  bindingCount: number;
  staleArtifacts: StaleArtifactInfo[];
  problems: string[];
  pdfCurrent: boolean | null;
  overleafConnected: boolean;
  pendingRewrites: number;
  onboarding: OnboardingStatus;
  nextSteps: string[];
  knowledgeBase: KnowledgeBaseSummary | null;
  textRules: RuleCounts | null;
}

/** Kotlin: `BindingInfo`. */
export interface BindingInfo {
  artifactId: string;
  file: string;
  line: number | null;
  renderedText: string | null;
}

/** Kotlin: `ArtifactInfo`. */
export interface ArtifactInfo {
  id: string;
  kind: string;
  path: string;
  selector: string | null;
  format: string | null;
  producerId: string;
  status: string;
  currentValue: string | null;
  bindings: BindingInfo[];
  bindingSnippet: string;
}

/** Kotlin: `LastProduced`. */
export interface LastProduced {
  commit: string | null;
  at: string | null;
  dirtyWorkingTree: boolean;
}

/** Kotlin: `ProducerInfo`. */
export interface ProducerInfo {
  id: string;
  script: string;
  interpreter: string;
  inputs: string[];
  args: string[];
  env: Record<string, string>;
  cwd: string | null;
  artifactIds: string[];
  downstreamProducers: string[];
  lastProduced: LastProduced | null;
  staleArtifacts: string[];
  runKind: string;
  target: string | null;
  paramNames: string[];
}

/** Kotlin: `InputHash`. */
export interface InputHash {
  path: string;
  currentHash: string;
}

/** Kotlin: `FreshnessReport` of `ProvenanceToolset.kt`. */
export interface FreshnessReport {
  producerId: string;
  inputs: InputHash[];
  inputsHashMatches: boolean;
  recordedInputsHash: string | null;
  currentInputsHash: string;
  artifacts: StaleArtifactInfo[];
  lastProduced: LastProduced | null;
}

/** Kotlin: `UnboundArtifact`. */
export interface UnboundArtifact {
  artifactId: string;
  path: string;
}

/** Kotlin: `BindingsReport`. */
export interface BindingsReport {
  bindings: BindingInfo[];
  unboundArtifacts: UnboundArtifact[];
  unknownIds: BindingInfo[];
}

/** Kotlin: `ValueMismatch`. */
export interface ValueMismatch {
  artifactId: string;
  file: string;
  line: number | null;
  expected: string;
  actual: string;
}

/** Kotlin: `RunInfo`. */
export interface RunInfo {
  runId: string;
  producerId: string;
  exitCode: number | null;
  state: string;
  runner: string;
  environmentKind: string | null;
  succeeded: boolean;
  timestamp: string | null;
  durationMs: number | null;
  timedOut: boolean;
  cancelled: boolean;
  hasStdout: boolean;
  hasStderr: boolean;
}

/** `Unknown producer '<id>'. acadus_list_producers lists the declared producers.` */
export function unknownProducer(id: string): string {
  return `Unknown producer '${id}'. acadus_list_producers lists the declared producers.`;
}

const MAX_RUNS = 200;

/**
 * Read-only views over the provenance graph that the views, gutter and dialogs show a person. Kotlin:
 * `ProvenanceOps` of `mcp/ProvenanceToolset.kt` (parity item AGT-40).
 */
export class ProvenanceOps {
  private readonly session: McpSession;

  constructor(
    private readonly workspace: AcadusWorkspace,
    session?: McpSession,
  ) {
    this.session = session ?? workspace.get(McpSessionKey);
  }

  private get graphService() {
    return this.workspace.get(ProvenanceGraphServiceKey);
  }

  private get detector() {
    return this.workspace.get(StalenessDetectorKey);
  }

  /**
   * The template of the manuscript: the recorded one, or the one detected in the manuscript folder when none was
   * recorded (a project made in PyCharm has no VS Code state yet). Kotlin: `AcadusProjectSettings.paperTemplate()`.
   */
  private async currentTemplate(): Promise<string> {
    const scaffolder = this.workspace.tryGet(ProjectScaffolderKey);
    return scaffolder
      ? await scaffolder.currentTemplateId()
      : this.workspace.platform.state.get('acadus.paperTemplate');
  }

  async status(reindex: boolean): Promise<AcadusStatus> {
    const ws = this.workspace;
    const { fs, settings, state } = ws.platform;
    const enabled = await AcadusProjectDetector.isEnabled(fs, ws.root);
    if (enabled && reindex) {
      await this.graphService.rebuild();
      await this.detector.recomputeAll();
    }

    const graph = this.graphService.graph();
    const latex = ws.tryGet(LaTeXProjectServiceKey);
    const rootAbsolute = latex ? await latex.findRootDocument() : undefined;
    const rootDoc = rootAbsolute === undefined ? null : await relativize(ws, rootAbsolute);
    const stale = enabled ? await this.staleArtifacts() : [];
    const kbService = ws.tryGet(KnowledgeBaseServiceKey);
    const kbStatus = kbService ? await kbService.status() : undefined;
    const kb = kbStatus?.present ? kbStatus : undefined;
    const pending = this.session.pendingRewrites().size;
    const pdfSync = ws.tryGet(LaTeXPdfSyncServiceKey);
    const pdfCurrent = rootDoc === null || !pdfSync ? null : await pdfSync.isPdfCurrent();
    const manifest = await fs.stat(ws.resolve('.acadus', 'manifest.yaml')).catch(() => undefined);
    const onboarding: OnboardingStatus = {
      initialized: manifest !== undefined,
      producerRegistered: graph.producers.length > 0,
      valueBound: graph.bindings.length > 0,
      regenerated: state.get('acadus.onboarding.propagated'),
      rewriteApproved: state.get('acadus.onboarding.approved'),
      pdfCompiled: state.get('acadus.onboarding.compiled'),
    };
    const problems = this.graphService.problems();
    const textRules = enabled ? await new TextRulesOps(ws).counts() : null;

    const nextSteps: string[] = [];
    if (!enabled) {
      nextSteps.push(
        'Call acadus_initialize_project to scaffold this repository as an Acadus project.',
      );
    } else {
      if (graph.producers.length === 0) {
        nextSteps.push(
          'Register a producer script with acadus_register_producer (acadus_detect_artifacts suggests its outputs).',
        );
      }
      if (graph.producers.length > 0 && graph.bindings.length === 0) {
        nextSteps.push(
          'Bind artifacts in the manuscript: see bindingSnippet in acadus_list_artifacts, or acadus_bind_figure.',
        );
      }
      if (stale.length > 0) {
        nextSteps.push(
          `${stale.length} artifact(s) are stale: acadus_regenerate_all_stale reruns their producers in dependency order.`,
        );
      }
      if (pending > 0) {
        nextSteps.push(
          `${pending} proposed prose rewrite(s) await review: acadus_list_pending_rewrites.`,
        );
      }
      if (textRules !== null) {
        const { broken, needsReview, cannotCheck, invalid } = textRules;
        if (broken > 0) {
          nextSteps.push(
            `${broken} claim(s) in the text contradict the values: acadus_check_rules lists them.`,
          );
        }
        if (needsReview > 0) {
          nextSteps.push(
            `${needsReview} text rule(s) wait for the person's review: acadus_check_rules lists them, acadus_accept_rules asks the person.`,
          );
        }
        if (cannotCheck + invalid > 0) {
          nextSteps.push(
            `${cannotCheck + invalid} text rule(s) cannot be tested: acadus_check_rules says why.`,
          );
        }
      }
      if (pdfCurrent === false) {
        nextSteps.push('The PDF is out of date with the manuscript: acadus_compile_manuscript.');
      }
      if (problems.length > 0) {
        nextSteps.push(
          'Fix the problems listed above; acadus_status with reindex=true rechecks them.',
        );
      }
      if (kb !== undefined && !kb.agentsConnected) {
        nextSteps.push(
          'Claude Code is not connected to the literature knowledge base: acadus_kb_connect_agents.',
        );
      }
    }

    const root = settings.get('acadus.manuscript.root');
    return {
      acadusEnabled: enabled,
      projectDir: ws.root,
      manifestPath: '.acadus/manifest.yaml',
      manuscriptRoot: root.trim() === '' ? 'paper/' : root,
      rootDocument: rootDoc,
      paperTemplate: await this.currentTemplate(),
      producerCount: graph.producers.length,
      artifactCount: graph.producers.reduce((sum, p) => sum + p.artifacts.length, 0),
      bindingCount: graph.bindings.length,
      staleArtifacts: stale,
      problems: problems.map((p) => (p.path ? `${p.message} (${p.path})` : p.message)),
      pdfCurrent,
      overleafConnected: ws.tryGet(OverleafSyncServiceKey)?.isConfigured() ?? false,
      pendingRewrites: pending,
      onboarding,
      knowledgeBase:
        kb && kbService
          ? {
              path: await kbService.displayPath(kb.root),
              papers: kb.papers,
              openProposals: kb.openProposals,
              agentsConnected: kb.agentsConnected,
            }
          : null,
      textRules,
      nextSteps,
    };
  }

  async staleArtifacts(): Promise<StaleArtifactInfo[]> {
    return (await this.detector.allStale()).map((status) => ({
      artifactId: status.artifactId,
      producerId: this.graphService.producerForArtifact(status.artifactId)?.id ?? null,
      reason: staleReasonWireName(status.reason),
    }));
  }

  async listArtifacts(producerId: string | null, staleOnly: boolean): Promise<ArtifactInfo[]> {
    await requireAcadusProject(this.workspace);
    const producers = this.graphService.graph().producers;
    if (producerId !== null && !producers.some((p) => p.id === producerId)) {
      toolError(unknownProducer(producerId));
    }
    const fingerprints = this.workspace.get(FingerprintServiceKey);
    const result: ArtifactInfo[] = [];
    for (const producer of producers) {
      if (producerId !== null && producer.id !== producerId) continue;
      for (const artifact of producer.artifacts) {
        const status = (await this.detector.statusFor(artifact.id, true)).reason;
        if (staleOnly && status === 'NONE') continue;
        const bindings: BindingInfo[] = [];
        for (const binding of this.graphService.bindingsForArtifact(artifact.id)) {
          bindings.push(await this.bindingInfo(binding));
        }
        result.push({
          id: artifact.id,
          kind: artifact.kind,
          path: artifact.path,
          selector: artifact.selector ?? null,
          format: artifact.format ?? null,
          producerId: producer.id,
          status: staleReasonWireName(status),
          currentValue: (await fingerprints.extractFormattedValue(artifact)) ?? null,
          bindings,
          bindingSnippet: bindingSnippet(artifact),
        });
      }
    }
    return result;
  }

  async listProducers(): Promise<ProducerInfo[]> {
    await requireAcadusProject(this.workspace);
    const graph = this.graphService.graph();
    const dag = this.graphService.producerDag();
    const result: ProducerInfo[] = [];
    for (const producer of graph.producers) {
      const staleArtifacts: string[] = [];
      for (const artifact of producer.artifacts) {
        if ((await this.detector.statusFor(artifact.id, true)).reason !== 'NONE') {
          staleArtifacts.push(artifact.id);
        }
      }
      const fingerprint = graph.fingerprints[producer.id];
      result.push({
        id: producer.id,
        script: producerRunSummary(producer),
        interpreter: producer.interpreter,
        inputs: producer.inputs,
        args: producer.args,
        env: producer.env,
        cwd: producer.cwd ?? null,
        artifactIds: producer.artifacts.map((a) => a.id),
        downstreamProducers: [...(dag.get(producer.id) ?? [])].sort(),
        lastProduced: fingerprint ? lastProduced(fingerprint) : null,
        staleArtifacts,
        runKind: producerRunKind(producer),
        target: producer.target ?? null,
        paramNames: producer.params ? Object.keys(producer.params).sort() : [],
      });
    }
    return result;
  }

  /** The same checks as the Explain Freshness view, so the agent and the user see one answer. */
  async explainFreshness(producerId: string): Promise<FreshnessReport> {
    await requireAcadusProject(this.workspace);
    const graph = this.graphService.graph();
    const producer = graph.producers.find((p) => p.id === producerId);
    if (!producer) return toolError(unknownProducer(producerId));
    const fingerprint = graph.fingerprints[producerId];
    const fingerprints = fingerprintServiceOf(this.workspace);

    const inputPaths = [
      ...producer.inputs.filter((input) => !isGlobInput(input)),
      ...(producer.script.length > 0 && !producer.inputs.includes(producer.script)
        ? [producer.script]
        : []),
    ].sort();
    const tree = new FileSystemTree(this.workspace.platform.fs, this.workspace.root);
    const inputs: InputHash[] = [];
    for (const inputPath of inputPaths) {
      inputs.push({ path: inputPath, currentHash: (await tree.fileHash(inputPath)) ?? 'missing' });
    }

    // Under the rules that recorded the fingerprint, as the staleness detector checks it.
    const version = fingerprint?.fingerprintVersion ?? CURRENT_FINGERPRINT_VERSION;
    const supported = supportsFingerprintVersion(fingerprints, version);
    const currentInputsHash = supported
      ? ((await currentInputsHashFor(fingerprints, producer, version)) ?? '')
      : '';
    let matches = false;
    if (fingerprint && supported) {
      const check = await checkFingerprint(fingerprints, producer, fingerprint);
      matches = check ? check.matches : await fingerprints.inputsHashMatches(producer, fingerprint);
    }
    const artifacts: StaleArtifactInfo[] = [];
    for (const artifact of producer.artifacts) {
      artifacts.push({
        artifactId: artifact.id,
        producerId,
        reason: staleReasonWireName((await this.detector.statusFor(artifact.id, true)).reason),
      });
    }
    return {
      producerId,
      inputs,
      inputsHashMatches: matches,
      recordedInputsHash: fingerprint?.inputsHash ?? null,
      currentInputsHash,
      artifacts,
      lastProduced: fingerprint ? lastProduced(fingerprint) : null,
    };
  }

  async listBindings(): Promise<BindingsReport> {
    await requireAcadusProject(this.workspace);
    const graph = this.graphService.graph();
    const declared: ArtifactDecl[] = graph.producers.flatMap((p) => p.artifacts);
    const knownIds = new Set(declared.map((a) => a.id));
    const bindings: BindingInfo[] = [];
    const unknownIds: BindingInfo[] = [];
    for (const binding of graph.bindings) {
      (knownIds.has(binding.artifactId) ? bindings : unknownIds).push(
        await this.bindingInfo(binding),
      );
    }
    return {
      bindings,
      unboundArtifacts: declared
        .filter((a) => this.graphService.bindingsForArtifact(a.id).length === 0)
        .map((a) => ({ artifactId: a.id, path: a.path })),
      unknownIds,
    };
  }

  async verifyValues(): Promise<ValueMismatch[]> {
    await requireAcadusProject(this.workspace);
    const problems = await this.workspace.get(ClaimGroundingServiceKey).verifyValues();
    const result: ValueMismatch[] = [];
    for (const problem of problems) {
      result.push({
        artifactId: problem.binding.artifactId,
        file: problem.binding.manuscriptPath,
        line: await lineOf(
          this.workspace,
          problem.binding.manuscriptPath,
          problem.binding.startOffset,
        ),
        expected: problem.expected,
        actual: problem.actual,
      });
    }
    return result;
  }

  async listRuns(producerId: string | null, limit: number): Promise<RunInfo[]> {
    await requireAcadusProject(this.workspace);
    const store = this.workspace.get(RunRecordStoreKey);
    const { fs } = this.workspace.platform;
    const runs = await store.list({
      ...(producerId === null ? {} : { producerId }),
      limit: Math.min(Math.max(limit, 1), MAX_RUNS),
    });
    const exists = async (name: string | null | undefined): Promise<boolean> =>
      name !== null &&
      name !== undefined &&
      (await fs.stat(path.join(store.runsDir(), name)).catch(() => undefined)) !== undefined;
    const result: RunInfo[] = [];
    for (const { fileId, record } of runs) {
      result.push({
        runId: fileId,
        producerId: record.producer_id,
        exitCode: record.exit_code ?? null,
        state: record.state,
        runner: record.runner,
        environmentKind: record.environment_identity?.kind ?? null,
        succeeded: isFinishedRecord(record),
        timestamp: record.timestamp,
        durationMs: record.duration_ms ?? null,
        timedOut: record.timed_out ?? false,
        cancelled: record.cancelled ?? false,
        hasStdout: await exists(record.stdout_file),
        hasStderr: await exists(record.stderr_file),
      });
    }
    return result;
  }

  async readRunLog(runId: string, stream: string, maxChars: number): Promise<string> {
    await requireAcadusProject(this.workspace);
    if (runId.includes('/') || runId.includes('\\') || runId.includes('..')) {
      toolError(`Invalid run id '${runId}'.`);
    }
    const store = this.workspace.get(RunRecordStoreKey);
    const { fs } = this.workspace.platform;
    const recordFile = path.join(store.runsDir(), `${runId}.json`);
    if ((await fs.stat(recordFile).catch(() => undefined)) === undefined) {
      toolError(`No run '${runId}'. acadus_list_runs lists run ids.`);
    }
    let record;
    try {
      record = parseRunRecord(await fs.readText(recordFile), runId);
    } catch (error) {
      return toolError(
        `Run '${runId}' has no readable record: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    let name: string | null | undefined;
    switch (stream.toLowerCase()) {
      case 'stdout':
        name = record.stdout_file;
        break;
      case 'stderr':
        name = record.stderr_file;
        break;
      default:
        return toolError(`Unknown stream '${stream}'. Use 'stdout' or 'stderr'.`);
    }
    if (name === null || name === undefined) return '';
    const text = await store.readLog(name);
    return text === undefined ? '' : tail(text, Math.max(maxChars, 100));
  }

  private async bindingInfo(binding: Binding): Promise<BindingInfo> {
    return {
      artifactId: binding.artifactId,
      file: binding.manuscriptPath,
      line: await lineOf(this.workspace, binding.manuscriptPath, binding.startOffset),
      renderedText: binding.renderedText ?? null,
    };
  }
}

function lastProduced(fingerprint: Fingerprint): LastProduced {
  return {
    commit: fingerprint.producedAtCommit,
    at: fingerprint.producedAtIso,
    dirtyWorkingTree: fingerprint.producedDirty,
  };
}
