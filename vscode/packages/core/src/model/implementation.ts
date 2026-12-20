/** The idea version an implementation is for, as stored in a record. Kotlin: `RecordIdea` in `implementation/ImplementationRecord.kt`. */
export interface RecordIdea {
  idea: string;
  version: number;
  kb?: string | null;
}

/** The agent job behind an implementation. Kotlin: `RecordAgent`. */
export interface RecordAgent {
  job_id: string;
  engine: string;
  /** Required in Kotlin's writer (null when no model was named); a reader may find it missing. */
  model?: string | null;
}

/** One check of an implementation record. Kotlin: `RecordCheck`. */
export interface RecordCheck {
  check: string;
  status: 'passed' | 'failed' | 'skipped';
  message?: string | null;
}

/** States of an implementation record. Kotlin: `ImplementationRecord.RUNNING` and the others. */
export const ImplementationState = {
  RUNNING: 'running',
  DONE: 'done',
  FAILED: 'failed',
  ABANDONED: 'abandoned',
} as const;

/** Kotlin: the four state constants of `ImplementationRecord`. */
export type ImplementationStateName = 'running' | 'done' | 'failed' | 'abandoned';

/** `format` of an implementation record. Kotlin: `ImplementationRecord.FORMAT`. */
export const IMPLEMENTATION_FORMAT = 'acadus-implementation/1';

/** Check ids written by the implementation flow. Kotlin: `ImplementationRecord.CHECK_*`. */
export const ImplementationCheck = {
  MANIFEST: 'manifest-valid',
  TESTS: 'producer-declares-tests',
  SMOKE: 'smoke-run',
} as const;

const IMPLEMENTATION_ID = /^impl-[a-z0-9-]+-[a-z0-9]{6}$/;

/** Whether `id` is `impl-<slug>-<6 characters>`. Kotlin: `ImplementationRecord.isValidId`. */
export function isValidImplementationId(id: string): boolean {
  return IMPLEMENTATION_ID.test(id);
}

/**
 * `.acadus/implementations/<id>.json`, format `acadus-implementation/1`, owned by acadus-exp
 * (`docs/agents/exp/implementations.md`). Snake_case on the wire; the writer includes every key, with null for
 * absent values (`explicitNulls = true`), and `format` is always present. A running record has a
 * null `head_commit` and `ended_at`; a done one has both. Kotlin: `ImplementationRecord`.
 */
export interface ImplementationRecord {
  format: string;
  id: string;
  plan: string;
  idea: RecordIdea;
  agent: RecordAgent;
  branch: string;
  base_commit: string;
  head_commit: string | null;
  producers: string[];
  checks: RecordCheck[];
  suggestions?: string[];
  state: ImplementationStateName;
  created_at: string;
  ended_at: string | null;
}

/**
 * The structured summary an implementing agent gives, kept in `.acadus/agent-jobs/<job id>.summary.json`
 * with snake_case keys. Kotlin: `ImplementationSummary` (camelCase there).
 */
export interface ImplementationSummaryFile {
  summary: string;
  deviations: string[];
  assumptions_changed: string[];
  hard: string[];
  revised_statement: string;
}

/** Lifecycle of a plan. Kotlin: `PlanStatus` (wire values). */
export type PlanStatus = 'draft' | 'approved' | 'implemented' | 'abandoned';

/** Every plan status. */
export const PLAN_STATUSES: readonly PlanStatus[] = [
  'draft',
  'approved',
  'implemented',
  'abandoned',
];

/** The run that decides whether an implementation works. Kotlin: `SmokeConfig` in `implementation/Plans.kt`. */
export interface SmokeConfig {
  producer: string;
  target?: string | null;
  params: Record<string, string>;
}

/** An idea version, as `idea-<slug>-<6>@<n>`, with the knowledge base's id when known. Kotlin: `IdeaRef`. */
export interface IdeaRef {
  idea: string;
  version: number;
  kb?: string | null;
}

/** `idea@version`. Kotlin: `IdeaRef.short`. */
export function ideaRefShort(ref: Pick<IdeaRef, 'idea' | 'version'>): string {
  return `${ref.idea}@${ref.version}`;
}

/**
 * `.acadus/plans/<id>.md` after reading: front matter plus the sections of the body.
 * Kotlin: `Plan` in `implementation/Plans.kt` (parsing and rendering stay with the C workstreams).
 */
export interface Plan {
  id: string;
  idea: IdeaRef;
  status: PlanStatus;
  createdAt: string;
  approvedAt?: string | null;
  approvedBy?: string | null;
  title: string;
  brief: string;
  approach: string;
  acceptanceCriteria: string[];
  smoke: SmokeConfig;
  outOfScope: string[];
}

const PLAN_ID = /^plan-[a-z0-9-]+-[a-z0-9]{6}$/;

/** Whether `id` is `plan-<slug>-<6 characters>`. Kotlin: `Plan.isValidId`. */
export function isValidPlanId(id: string): boolean {
  return PLAN_ID.test(id);
}
