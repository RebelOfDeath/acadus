import type {
  AgentCapability,
  AgentEvent,
  AgentJob,
  AgentResult,
  EngineStatus,
} from '../model/agents';
import type { Disposable } from './disposable';
import type { Operation } from './progress';
import { type AcadusWorkspace, serviceKey } from './workspace';

/** The engine and model a role resolves to. Kotlin: `ResolvedRole`. */
export interface ResolvedRole {
  role: string;
  engineId: string;
  /** `null` means the engine's own default model. */
  model: string | null;
}

/** A running job. Kotlin: `AgentHandle`. */
export interface AgentHandle {
  readonly jobId: string;
  /** Calls `listener` for every event, including those that came before this call, then for new ones. */
  addListener(listener: (event: AgentEvent) => void): Disposable;
  /** Ask the engine to stop. Safe to call more than once and after the job ended. */
  cancel(): void;
  /**
   * Resolve when the job ends. When `token` is cancelled the job is cancelled and the result status is
   * `cancelled`; when `timeoutMs` passes it is `timed_out`. Never rejects.
   */
  wait(options?: { token?: Operation['token']; timeoutMs?: number | null }): Promise<AgentResult>;
}

/**
 * Runs {@link AgentJob}s: one implementation per way of reaching a model (`claude-cli`, `codex-cli`,
 * `openai-compatible`). Callers never use an engine directly; they submit jobs to the {@link AgentService}.
 * Kotlin: `AgentEngine`.
 */
export interface AgentEngine {
  /** The id settings use, such as `claude-cli`. */
  readonly id: string;
  readonly capabilities: ReadonlySet<AgentCapability>;
  /**
   * Whether the engine is usable now, which may mean a real round trip. `executable` overrides the
   * configured program for engines that run one.
   */
  check(executable?: string | null, operation?: Operation): Promise<EngineStatus>;
  /**
   * Start `job` and return at once. A failure to start comes back as a handle whose result is `failed`,
   * not as an exception.
   */
  submit(
    job: AgentJob,
    resolvedModel: string | null,
    workspace: AcadusWorkspace | null,
  ): AgentHandle;
}

/** The installed engines. Replaces the `com.jetbrains.acadus.agentEngine` extension point. Kotlin: `AgentEngines`. */
export interface AgentEngineRegistry {
  all(): readonly AgentEngine[];
  find(id: string): AgentEngine | undefined;
  ids(): string[];
  /** Add an engine; the returned handle removes it. A second engine with the same id replaces nothing and throws. */
  register(engine: AgentEngine): Disposable;
  /**
   * Say that the engine called `id` exists but cannot be used now, for the `reason`. A job that names it fails
   * with the "engine unavailable" text and that reason, not with "not installed". The returned handle removes
   * the mark. The mark does not make the engine appear in `all`, `find` or `ids`.
   */
  markAbsent(id: string, reason: string): Disposable;
  /** The reason given to {@link markAbsent} for `id`, when it is marked and no engine with that id is registered. */
  absentReason(id: string): string | undefined;
  /** `AgentEngine.check` for the engine called `id`, or an unavailable status when none has that id. */
  check(id: string, executable?: string | null, operation?: Operation): Promise<EngineStatus>;
}

/**
 * The one way to call a model or an agent. A caller describes an {@link AgentJob}; the service picks the
 * engine and model from settings, refuses a job the engine cannot satisfy, applies timeout and
 * cancellation, checks a structured reply against its schema, and writes `.acadus/agent-jobs/<id>.json`.
 * It never throws to the caller: every problem is an {@link AgentResult}. Kotlin: `AgentService`.
 */
export interface AgentService {
  resolve(role: string): Promise<ResolvedRole>;
  run(job: AgentJob, operation?: Operation): Promise<AgentResult>;
}

export const AgentServiceKey = serviceKey<AgentService>('acadus.agents.service');
export const AgentEngineRegistryKey = serviceKey<AgentEngineRegistry>('acadus.agents.engines');
