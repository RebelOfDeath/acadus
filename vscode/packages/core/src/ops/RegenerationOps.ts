import {
  ExecutionServiceKey,
  ProvenanceGraphServiceKey,
  PropagationServiceKey,
} from '../contracts/services';
import type { Operation } from '../contracts/progress';
import type { AcadusWorkspace } from '../contracts/workspace';
import { executionSucceeded } from '../model/execution';
import type { PropagationResult, ProposedRewrite } from '../model/propagation';
import { tryApplyRewrite } from '../propagation/applyRewrite';
import { modelAllowed } from '../rules/modelCall';
import { TextRuleServiceKey } from '../rules/TextRuleService';
import { WordingServiceKey } from '../rules/WordingService';
import { type McpSession, McpSessionKey } from './McpSession';
import { ProvenanceOps, type StaleArtifactInfo, unknownProducer } from './ProvenanceOps';
import { type RuleInfo, type RuleRef, TextRulesOps } from './TextRulesOps';
import { lineOf, relativize, requireAcadusProject, tail, toolError } from './support';

/** Kotlin: `ProducerRunReport`. The last four fields are optional in Kotlin and always written here. */
export interface ProducerRunReport {
  producerId: string;
  succeeded: boolean;
  exitCode: number;
  timedOut: boolean;
  cancelled: boolean;
  durationMs: number;
  notRunReason: string | null;
  changedArtifacts: string[];
  unchangedArtifacts: string[];
  stderrTail: string;
  stderrFile: string | null;
  runner: string | null;
  runId: string | null;
  state: string | null;
  failureCode: string | null;
}

/** Kotlin: `RewriteInfo`. */
export interface RewriteInfo {
  rewriteId: string;
  artifactId: string;
  file: string;
  line: number | null;
  original: string;
  proposed: string;
}

/** Kotlin: `RegenerationReport`. */
export interface RegenerationReport {
  runs: ProducerRunReport[];
  proposedRewrites: RewriteInfo[];
  remainingStale: StaleArtifactInfo[];
  /** The text rules that the values break, or that cannot be tested, after the runs. */
  ruleProblems: RuleInfo[];
}

/** Kotlin: `PendingRewrites`. */
export interface PendingRewrites {
  rewrites: RewriteInfo[];
}

/** Kotlin: `SuggestedWordingInfo`. */
export interface SuggestedWordingInfo {
  rewrites: RewriteInfo[];
  /** Sentences that got no proposal, as `file:line: why`. */
  failures: string[];
}

/** Kotlin: `RewriteDecision`. */
export interface RewriteDecision {
  rewriteId: string;
  applied: boolean;
  reason: string | null;
}

const STDERR_TAIL = 4000;

function unknownRewrite(id: string): string {
  return `No pending rewrite '${id}'. acadus_list_pending_rewrites lists them.`;
}

/**
 * Regenerate and propagate, minus the modal approval loop: proposed prose rewrites are parked in the
 * {@link McpSession} for the agent to apply or discard, which is what the review decides. Kotlin:
 * `RegenerationOps` of `mcp/RegenerationToolset.kt` (parity items AGT-42, RWR-21).
 */
export class RegenerationOps {
  private readonly session: McpSession;

  constructor(
    private readonly workspace: AcadusWorkspace,
    session?: McpSession,
  ) {
    this.session = session ?? workspace.get(McpSessionKey);
  }

  /** Resolves the producer to run from either id, as Regenerate Element does from the caret's artifact. */
  async resolveProducer(producerId: string | null, artifactId: string | null): Promise<string> {
    await requireAcadusProject(this.workspace);
    const graph = this.workspace.get(ProvenanceGraphServiceKey);
    if (producerId !== null && producerId.trim() !== '') {
      if (!graph.graph().producers.some((p) => p.id === producerId)) {
        toolError(unknownProducer(producerId));
      }
      return producerId;
    }
    if (artifactId !== null && artifactId.trim() !== '') {
      const producer = graph.producerForArtifact(artifactId);
      if (!producer) {
        toolError(
          `Unknown artifact '${artifactId}'. acadus_list_artifacts lists the declared artifacts.`,
        );
      }
      return producer.id;
    }
    return toolError('Pass producerId or artifactId.');
  }

  /**
   * Runs one producer through the runner the settings name. `target` and `params` go to acadus-exp; the
   * built-in runner has neither, so passing one with it is an error that says so, and nothing runs.
   */
  async regenerate(
    producerId: string,
    operation: Operation,
    target: string | null = null,
    params: Readonly<Record<string, string>> | null = null,
  ): Promise<RegenerationReport> {
    this.checkRunnerFor(target, params);
    const propagation = this.workspace.get(PropagationServiceKey);
    const result = await propagation.regenerateProducer(producerId, operation, {
      target: nonBlank(target),
      params: params ?? {},
    });
    return await this.report([result]);
  }

  async regenerateAllStale(
    operation: Operation,
    target: string | null = null,
  ): Promise<RegenerationReport> {
    await requireAcadusProject(this.workspace);
    this.checkRunnerFor(target, null);
    const results = await this.workspace
      .get(PropagationServiceKey)
      .regenerateAllStale(operation, { target: nonBlank(target) });
    return await this.report(results);
  }

  /** A target or parameters need acadus-exp; the built-in runner has neither. */
  checkRunnerFor(target: string | null, params: Readonly<Record<string, string>> | null): void {
    if (
      (target === null || target.trim() === '') &&
      (params === null || Object.keys(params).length === 0)
    ) {
      return;
    }
    if (this.workspace.get(ExecutionServiceKey).runnerKind() !== 'acadus-exp') {
      toolError(
        'A target or parameters need the acadus-exp runner, and this project uses the built-in runner (VS Code setting acadus.runner.kind).',
      );
    }
  }

  async propagateFromOutputs(
    producerId: string,
    operation: Operation,
  ): Promise<RegenerationReport> {
    const result = await this.workspace
      .get(PropagationServiceKey)
      .propagateOnly(producerId, operation);
    return await this.report([result]);
  }

  /** Suggest wording for the broken rules `refs` name, or for all of them, and park the proposals for a decision. */
  async suggestWording(
    refs: readonly RuleRef[],
    operation: Operation,
  ): Promise<SuggestedWordingInfo> {
    await requireAcadusProject(this.workspace);
    if (refs.length > 0) {
      const { rules } = await this.workspace.get(TextRuleServiceKey).check();
      for (const ref of refs) {
        const rule = rules.find((r) => r.file === ref.file && r.line === ref.line);
        if (rule?.state !== 'broken') {
          toolError(
            `No broken rule at ${ref.file}:${ref.line}. acadus_check_rules lists the rules.`,
          );
        }
      }
    }
    const { rewrites, failures } = await this.workspace
      .get(WordingServiceKey)
      .suggest(
        (rule) =>
          refs.length === 0 || refs.some((r) => r.file === rule.file && r.line === rule.line),
        operation,
      );
    return { rewrites: await this.park(rewrites), failures: [...failures] };
  }

  /** Keep proposals for a decision. A new proposal for a sentence takes the place of the one that waits. */
  private async park(rewrites: readonly ProposedRewrite[]): Promise<RewriteInfo[]> {
    for (const [id, waiting] of this.session.pendingRewrites()) {
      const again = rewrites.some(
        (rewrite) =>
          rewrite.manuscriptPath === waiting.manuscriptPath &&
          rewrite.originalSentence === waiting.originalSentence,
      );
      if (again) this.session.removeRewrite(id);
    }
    const infos: RewriteInfo[] = [];
    for (const [id, rewrite] of this.session.addRewrites(rewrites)) {
      infos.push(await this.rewriteInfo(id, rewrite));
    }
    return infos;
  }

  /** With the setting `suggest`, wording for the claims that a run broke. A failed call leaves them in `ruleProblems`. */
  private async wordingAfterRun(): Promise<RewriteInfo[]> {
    if (this.workspace.platform.settings.get('acadus.rules.onBroken') !== 'suggest') return [];
    if (!(await modelAllowed(this.workspace))) return [];
    try {
      const { rewrites } = await this.workspace.get(WordingServiceKey).suggest();
      return await this.park(rewrites);
    } catch (error) {
      this.workspace.platform.log.warn(
        `Suggesting wording failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return [];
    }
  }

  async pendingRewrites(): Promise<PendingRewrites> {
    const rewrites: RewriteInfo[] = [];
    for (const [id, rewrite] of this.session.pendingRewrites()) {
      rewrites.push(await this.rewriteInfo(id, rewrite));
    }
    return { rewrites };
  }

  async applyRewrite(rewriteId: string, replacement: string | null): Promise<RewriteDecision> {
    const rewrite = this.session.rewrite(rewriteId);
    if (!rewrite) return toolError(unknownRewrite(rewriteId));
    const skipReason = await tryApplyRewrite(
      this.workspace,
      rewrite,
      replacement ?? rewrite.proposedSentence,
    );
    if (skipReason !== undefined) {
      return {
        rewriteId,
        applied: false,
        reason: `${skipReason}; regenerate to get a fresh proposal`,
      };
    }
    this.session.removeRewrite(rewriteId);
    await this.workspace.platform.state.update('acadus.onboarding.approved', true);
    return { rewriteId, applied: true, reason: null };
  }

  discardRewrite(rewriteId: string): RewriteDecision {
    if (rewriteId === 'all') {
      const count = this.session.clearRewrites();
      return { rewriteId, applied: false, reason: `discarded ${count} rewrite(s)` };
    }
    if (!this.session.removeRewrite(rewriteId)) return toolError(unknownRewrite(rewriteId));
    return { rewriteId, applied: false, reason: 'discarded' };
  }

  private async report(results: readonly PropagationResult[]): Promise<RegenerationReport> {
    const stored = this.session.addRewrites(
      results.filter((r) => executionSucceeded(r.executed)).flatMap((r) => r.proposedRewrites),
    );
    const runs: ProducerRunReport[] = [];
    for (const r of results) {
      const succeeded = executionSucceeded(r.executed);
      runs.push({
        producerId: r.producerId,
        succeeded,
        exitCode: r.executed.exitCode,
        timedOut: r.executed.timedOut ?? false,
        cancelled: r.executed.cancelled ?? false,
        durationMs: r.executed.durationMs,
        notRunReason: r.notRunReason ?? null,
        changedArtifacts: r.updatedArtifacts.filter((u) => u.changed).map((u) => u.artifactId),
        unchangedArtifacts: r.updatedArtifacts.filter((u) => !u.changed).map((u) => u.artifactId),
        stderrTail: succeeded ? '' : tail(r.executed.stderr, STDERR_TAIL),
        stderrFile: r.executed.stderrFilePath
          ? await relativize(this.workspace, r.executed.stderrFilePath)
          : null,
        runner: r.executed.runner ?? null,
        runId: r.executed.runId ?? null,
        state: r.executed.state ?? null,
        failureCode: r.executed.failureCode ?? null,
      });
    }
    const proposedRewrites: RewriteInfo[] = [];
    for (const [id, rewrite] of stored) proposedRewrites.push(await this.rewriteInfo(id, rewrite));
    if (runs.some((run) => run.succeeded)) proposedRewrites.push(...(await this.wordingAfterRun()));
    return {
      runs,
      proposedRewrites,
      remainingStale: await new ProvenanceOps(this.workspace, this.session).staleArtifacts(),
      ruleProblems: await new TextRulesOps(this.workspace).problems(),
    };
  }

  private async rewriteInfo(id: string, rewrite: ProposedRewrite): Promise<RewriteInfo> {
    return {
      rewriteId: id,
      artifactId: rewrite.binding.artifactId,
      file: rewrite.manuscriptPath,
      line:
        rewrite.sentenceStartOffset >= 0
          ? await lineOf(this.workspace, rewrite.manuscriptPath, rewrite.sentenceStartOffset)
          : null,
      original: rewrite.originalSentence,
      proposed: rewrite.proposedSentence,
    };
  }
}

function nonBlank(value: string | null): string | null {
  return value === null || value.trim() === '' ? null : value;
}
