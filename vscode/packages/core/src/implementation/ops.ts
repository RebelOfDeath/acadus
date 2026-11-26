import type { Operation } from '../contracts/progress';
import { NO_OPERATION } from '../contracts/progress';
import { ToolError } from '../contracts/errors';
import { type AcadusWorkspace, serviceKey } from '../contracts/workspace';
import { ideaRefShort, PLAN_STATUSES, type Plan, type PlanStatus } from '../model/implementation';
import type { ImplementationRecord } from '../model/implementation';
import { ImplementationError } from './errors';
import { FeedbackServiceKey, type ProposalDraft } from './feedback';
import { GitFailure, GitWork } from './gitWork';
import { ImplementationServiceKey } from './implementationService';
import { PlanServiceKey } from './planService';
import { planPath } from './plans';
import type { ImplementationSummary } from './summary';
import { osUserName } from './util';

/**
 * What the seven plan and implementation tools return, in the shapes the Kotlin toolset serialises (camelCase).
 * Kotlin: `mcp/ImplementationToolset.kt`.
 */
export interface SmokeInfo {
  producer: string;
  target: string | null;
  params: Record<string, string>;
}

export interface PlanInfo {
  id: string;
  /** Project-relative path of the plan file. */
  path: string;
  idea: string;
  ideaVersion: number;
  status: string;
  title: string;
  approvedBy: string | null;
  smoke: SmokeInfo;
  acceptanceCriteria: string[];
}

export interface PlanListInfo {
  plans: PlanInfo[];
}

export interface CheckInfo {
  check: string;
  status: string;
  message: string | null;
}

export interface ImplementationInfo {
  id: string;
  plan: string;
  state: string;
  branch: string;
  worktree: string;
  baseCommit: string;
  headCommit: string | null;
  producers: string[];
  checks: CheckInfo[];
  suggestions: string[];
  summary: string | null;
  deviations: string[];
  assumptionsChanged: string[];
  hard: string[];
  warnings: string[];
}

export interface DraftInfo {
  kind: string;
  ideaId: string;
  type: string;
  label: string;
  statement: string;
  rationale: string;
}

export interface FeedbackInfo {
  /** True when the proposals were filed; false when this is only the preview. */
  filed: boolean;
  message: string;
  drafts: DraftInfo[];
  proposalIds: string[];
}

export interface ReviewInfo {
  plan: string;
  branch: string;
  baseCommit: string;
  tip: string;
  merged: boolean;
  commits: string[];
  changedFiles: string[];
}

export interface MarkImplementedInfo {
  plan: string;
  status: string;
  merged: boolean;
}

/**
 * Plans and implementations for agents: the same steps a person takes in the editor, without any UI. The MCP
 * host (workstream E7) wraps each method as a tool, asks the person where the Kotlin toolset asks (approve,
 * implement, file proposals), and reports a {@link ToolError} as a normal error result. Never pushes or merges.
 * Kotlin: `ImplementationOps`.
 */
export class ImplementationOps {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get plans() {
    return this.workspace.get(PlanServiceKey);
  }

  private get impl() {
    return this.workspace.get(ImplementationServiceKey);
  }

  /** Reports the failures a person should read as they are as tool errors. */
  private async guarded<T>(block: () => Promise<T>): Promise<T> {
    try {
      return await block();
    } catch (error) {
      if (error instanceof ImplementationError || error instanceof GitFailure) {
        throw new ToolError(error.message.length > 0 ? error.message : 'The operation failed.');
      }
      throw error;
    }
  }

  private async requireAcadusProject(): Promise<void> {
    const stat = await this.workspace.platform.fs.stat(this.workspace.resolve('.acadus'));
    if (stat?.type !== 'directory') {
      throw new ToolError(
        'This project is not an Acadus project yet (no .acadus/ directory). Call acadus_initialize_project first.',
      );
    }
  }

  planInfo(plan: Plan): PlanInfo {
    return {
      id: plan.id,
      path: planPath(plan.id),
      idea: plan.idea.idea,
      ideaVersion: plan.idea.version,
      status: plan.status,
      title: plan.title,
      approvedBy: plan.approvedBy ?? null,
      smoke: {
        producer: plan.smoke.producer,
        target: plan.smoke.target ?? null,
        params: plan.smoke.params,
      },
      acceptanceCriteria: plan.acceptanceCriteria,
    };
  }

  async planIdea(ideaId: string, operation: Operation = NO_OPERATION): Promise<PlanInfo> {
    await this.requireAcadusProject();
    return this.guarded(async () =>
      this.planInfo(await this.plans.planFromIdea(ideaId, operation)),
    );
  }

  async listPlans(status = ''): Promise<PlanListInfo> {
    await this.requireAcadusProject();
    const trimmed = status.trim();
    let wanted: PlanStatus | undefined;
    if (trimmed.length > 0) {
      wanted = PLAN_STATUSES.find((s) => s === trimmed);
      if (wanted === undefined) {
        throw new ToolError(
          `Unknown status '${status}'. Use draft, approved, implemented, or abandoned.`,
        );
      }
    }
    const all = await this.guarded(() => this.plans.list());
    return {
      plans: all
        .filter((p) => wanted === undefined || p.status === wanted)
        .map((p) => this.planInfo(p)),
    };
  }

  /** The text the person is asked to confirm before an agent's approval goes through. */
  async approveDetails(planId: string): Promise<string> {
    await this.requireAcadusProject();
    const p = await this.guarded(() => this.plans.load(planId));
    return (
      `An AI agent wants to approve plan ${p.id} (${p.title}) for ${ideaRefShort(p.idea)}. Approving lets an agent build exactly what the plan says on its own branch. ` +
      `Smoke run: ${p.smoke.producer}.`
    );
  }

  async approve(planId: string): Promise<PlanInfo> {
    await this.requireAcadusProject();
    return this.guarded(async () =>
      this.planInfo(await this.plans.approve(planId, osUserName() ?? 'unknown')),
    );
  }

  /** The text the person is asked to confirm before an agent starts an implementation. */
  async implementDetails(planId: string): Promise<string> {
    await this.requireAcadusProject();
    const p = await this.guarded(() => this.plans.load(planId));
    return (
      `An AI agent wants to start an implementation agent on plan ${p.id} (${p.title}). It will create the branch ${this.impl.branchName(p.id)} ` +
      `in a worktree at ${await this.impl.worktreePath(p.id)}, run commands there, and use the model's time and cost. Nothing is pushed or merged.`
    );
  }

  async implement(
    planId: string,
    commitPlan = false,
    operation: Operation = NO_OPERATION,
  ): Promise<ImplementationInfo> {
    await this.requireAcadusProject();
    const outcome = await this.guarded(() => this.impl.implement(planId, commitPlan, operation));
    return this.info(outcome.record, outcome.worktree, outcome.summary, outcome.warnings);
  }

  private info(
    record: ImplementationRecord,
    worktree: string,
    summary: ImplementationSummary | undefined,
    warnings: string[] = [],
  ): ImplementationInfo {
    return {
      id: record.id,
      plan: record.plan,
      state: record.state,
      branch: record.branch,
      worktree,
      baseCommit: record.base_commit,
      headCommit: record.head_commit,
      producers: record.producers,
      checks: record.checks.map((c) => ({
        check: c.check,
        status: c.status,
        message: c.message ?? null,
      })),
      suggestions: record.suggestions ?? [],
      summary: summary?.summary ?? null,
      deviations: summary?.deviations ?? [],
      assumptionsChanged: summary?.assumptionsChanged ?? [],
      hard: summary?.hard ?? [],
      warnings,
    };
  }

  /** The drafts for the plan's newest implementation. Nothing is filed. */
  async feedbackPreview(planId: string): Promise<ProposalDraft[]> {
    await this.requireAcadusProject();
    const plan = await this.guarded(() => this.plans.load(planId));
    const summary = await this.impl.loadSummary(planId);
    if (summary === undefined) {
      throw new ToolError(`Plan ${planId} has no implementation summary to draft proposals from.`);
    }
    return this.workspace.get(FeedbackServiceKey).draft(plan, summary);
  }

  /** Files `drafts` (after the caller has asked the person) and stores the proposal ids in the record. Returns the ids. */
  async feedbackFile(
    planId: string,
    drafts: readonly ProposalDraft[],
    operation: Operation = NO_OPERATION,
  ): Promise<string[]> {
    const ids = await this.guarded(async () =>
      (await this.workspace.get(FeedbackServiceKey).file(drafts, operation)).map((f) => f.id),
    );
    if (ids.length > 0) await this.guarded(() => this.impl.recordSuggestions(planId, ids));
    return ids;
  }

  draftInfo(draft: ProposalDraft): DraftInfo {
    return {
      kind: draft.kind,
      ideaId: draft.ideaId,
      type: draft.type,
      label: draft.label,
      statement: draft.statement,
      rationale: draft.rationale,
    };
  }

  async review(planId: string): Promise<ReviewInfo> {
    await this.requireAcadusProject();
    const found = await this.impl.findRecord(planId);
    if (!found) throw new ToolError(`There is no implementation record for plan ${planId}.`);
    const { record, dir } = found;
    const git = new GitWork(this.workspace.platform.process, this.workspace.root);
    const tip = (await git.resolve(record.branch)) ?? record.head_commit ?? undefined;
    if (tip === undefined) {
      throw new ToolError(`The branch ${record.branch} is gone and the record has no head commit.`);
    }
    const commits = await new GitWork(this.workspace.platform.process, dir)
      .log(record.base_commit, tip)
      .catch(() => []);
    const files = await git.changedFiles(record.base_commit, tip).catch(() => []);
    return {
      plan: planId,
      branch: record.branch,
      baseCommit: record.base_commit,
      tip,
      merged: await this.impl.isMerged(planId),
      commits,
      changedFiles: files,
    };
  }

  async markImplemented(planId: string, force = false): Promise<MarkImplementedInfo> {
    await this.requireAcadusProject();
    const merged = await this.impl.isMerged(planId);
    if (!merged && !force) {
      throw new ToolError(
        `The branch of plan ${planId} is not merged into the current branch. Merge it first, or pass force to mark the plan implemented anyway.`,
      );
    }
    const plan = await this.guarded(() => this.plans.setStatus(planId, 'implemented'));
    return { plan: plan.id, status: plan.status, merged };
  }
}

export const ImplementationOpsKey = serviceKey<ImplementationOps>('acadus.implementation.ops');
