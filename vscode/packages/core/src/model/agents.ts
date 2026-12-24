import type { JsonValue } from './json';

/**
 * The features that submit jobs. A role picks the engine and the model from settings.
 * Kotlin: `AgentRole` in `agents/AgentJob.kt`.
 */
export const AgentRole = {
  REWRITE: 'rewrite',
  TEMPLATE_MIGRATION: 'template-migration',
  PLAN: 'plan',
  IMPLEMENT: 'implement',
  TEXT_CHECK: 'text-check',
  HEALTH_CHECK: 'health-check',
  ALL: ['rewrite', 'template-migration', 'plan', 'implement', 'text-check', 'health-check'],
} as const;

/** One of the six built-in roles. A job's `role` is a plain string in Kotlin; this is the known set. */
export type AgentRoleName = (typeof AgentRole.ALL)[number];

/**
 * What an engine can do. Kotlin: `AgentCapability` (upper-case enum there; the wire-style names
 * below follow the lower-case-with-underscore text the Kotlin code prints).
 */
export type AgentCapability =
  | 'completion'
  | 'agentic'
  | 'mcp'
  /** The engine itself constrains its reply to a JSON Schema. The layer validates the reply whatever this says. */
  | 'structured_output'
  | 'streaming'
  /** Slash commands that Claude Code resolves from `.claude/skills/`. */
  | 'claude_code_skills';

/** Kotlin: `AgentKind`. Written lower-case in job records. */
export type AgentKind = 'completion' | 'agentic';

/** How much a job may change. Kotlin: `PermissionProfile`. Written in this form (`read-only`) in job records. */
export type PermissionProfile = 'read-only' | 'edit-workspace' | 'edit-and-run';

/** A profile with optional explicit tool names on top, in the engine's own naming. Kotlin: `AgentPermissions`. */
export interface AgentPermissions {
  profile: PermissionProfile;
  allowedTools: string[];
  deniedTools: string[];
}

/** An MCP server a job may use, started as a process. Kotlin: `McpServerConfig.Stdio`. */
export interface McpStdioServerConfig {
  type: 'stdio';
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
}

/** An MCP server a job may use, reached over HTTP. Kotlin: `McpServerConfig.Http`. */
export interface McpHttpServerConfig {
  type: 'http';
  name: string;
  url: string;
  /**
   * Headers sent with every request. A value may refer to an environment variable as `${NAME}`, for
   * example `Authorization: Bearer ${ACADUS_MCP_TOKEN}`. The reference stays in the config text (an
   * engine writes it out as it is, or turns it into the engine's own form, such as Codex's
   * `bearer_token_env_var`), and the variable's value reaches the child process through the job's `env`.
   * A secret therefore never appears in a command line or in a config file. Not in the Kotlin plugin.
   */
  headers?: Record<string, string>;
}

/** Kotlin: `McpServerConfig`. */
export type McpServerConfig = McpStdioServerConfig | McpHttpServerConfig;

/** What the reply must look like. Kotlin: `AgentOutput`. `schema` is JSON Schema text. */
export type AgentOutput = { type: 'text' } | { type: 'json-schema'; schema: string };

/** Every field is optional; a missing field means the engine's own default. Kotlin: `AgentLimits`. */
export interface AgentLimits {
  timeoutMs?: number | null;
  maxTurns?: number | null;
  maxCostUsd?: number | null;
  /** Cap on the reply's length in tokens, for engines that call a model API directly. */
  maxOutputTokens?: number | null;
}

/** The versioned prompt template a job's prompts came from. Kotlin: `PromptRef`. */
export interface PromptRef {
  id: string;
  version: number;
}

/**
 * What a caller submits. Kotlin: `AgentJob` in `agents/AgentJob.kt`. The layer does not change
 * `prompt` or `systemPrompt`. Defaults in Kotlin: `permissions` read-only, `mcp` empty, `output` text,
 * `limits` empty, `needs` empty; `id` is generated from the role and the local time.
 */
export interface AgentJob {
  role: string;
  kind: AgentKind;
  prompt: string;
  systemPrompt?: string | null;
  /** Absolute path of the directory an agentic job works in (the project, a shadow copy, a worktree). */
  workspace?: string | null;
  permissions?: AgentPermissions;
  mcp?: McpServerConfig[];
  output?: AgentOutput;
  limits?: AgentLimits;
  needs?: AgentCapability[];
  /** How much the model thinks, for engines that take it. Missing means the engine's own default. */
  effort?: 'low' | 'medium' | 'high' | null;
  /** Overrides the model the role's settings name. Blank means no override. */
  model?: string | null;
  promptTemplate?: PromptRef | null;
  /** Path of the program a CLI engine runs, when the caller has one more specific than the setting. */
  executable?: string | null;
  /**
   * Environment variables added to the engine's child process, for values that must not appear in a
   * command line, such as the token that `${ACADUS_MCP_TOKEN}` in an MCP server header refers to. Never
   * written to a job record. Not in the Kotlin plugin.
   */
  env?: Record<string, string>;
  /** File-name-safe id: `<role>-<yyyyMMdd'T'HHmmss>-<6 random characters>`. Generated when absent. */
  id?: string;
}

/** An engine's answer to its check. Kotlin: `EngineStatus` in `agents/AgentEngine.kt`. */
export interface EngineStatus {
  available: boolean;
  version?: string | null;
  /** Why the engine is not usable. Null when available. */
  reason?: string | null;
  /** One line for a person: the version and what was verified, or the reason. */
  detail: string;
}

/**
 * How a job ended. Kotlin: `AgentStatus`. The values are what `status.name.lowercase()` writes into
 * job records (`timed_out`, `invalid_output`).
 */
export type AgentStatus = 'succeeded' | 'failed' | 'timed_out' | 'cancelled' | 'invalid_output';

/** Token and cost counts of a job. Kotlin: `AgentUsage`. */
export interface AgentUsage {
  /** Input that was neither read from a prompt cache nor written to one. */
  inputTokens?: number | null;
  outputTokens?: number | null;
  /** Input read from the prompt cache, and input written to it. */
  cacheReadTokens?: number | null;
  cacheCreationTokens?: number | null;
  costUsd?: number | null;
  turns?: number | null;
}

/** The outcome of a job. Kotlin: `AgentResult`. `text` defaults to the empty string. */
export interface AgentResult {
  status: AgentStatus;
  text: string;
  /** The reply as JSON, when the job gave a schema and the reply satisfied it. */
  parsed?: JsonValue;
  usage?: AgentUsage | null;
  /** Paths relative to the workspace, or null when the engine cannot tell. */
  changedFiles?: string[] | null;
  error?: string | null;
  /** Where the engine kept a transcript (a file or a session id), if it kept one. */
  transcript?: string | null;
  /** The engine could not be started at all, as opposed to a job that ran and failed. Default false. */
  engineUnavailable?: boolean;
}

/** What happens while a job runs. Kotlin: `AgentEvent`. */
export type AgentEvent =
  | { type: 'text'; text: string }
  | { type: 'tool-call'; tool: string; detail: string }
  | { type: 'file-change'; path: string }
  | { type: 'usage'; usage: AgentUsage };

/**
 * `.acadus/agent-jobs/<job id>.json`: the role, engine, model, prompt template and outcome of one
 * job. No prompts, replies, keys or tokens. camelCase on the wire. The writer includes properties
 * that hold their default (`encodeDefaults = true`) and leaves nulls out (`explicitNulls = false`).
 * Kotlin: `AgentJobRecord` in `agents/AgentJobRecord.kt`.
 */
export interface AgentJobRecord {
  /** `acadus-agent-job/1`. */
  schema: string;
  id: string;
  role: string;
  kind: string;
  engine: string;
  model?: string | null;
  promptTemplateId?: string | null;
  promptTemplateVersion?: number | null;
  permissionProfile: string;
  workspace?: string | null;
  mcpServers: string[];
  status: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  inputTokens?: number | null;
  outputTokens?: number | null;
  cacheReadTokens?: number | null;
  cacheCreationTokens?: number | null;
  costUsd?: number | null;
  turns?: number | null;
  changedFiles?: string[] | null;
  transcript?: string | null;
  error?: string | null;
}

/** The `schema` value of an {@link AgentJobRecord}. */
export const AGENT_JOB_RECORD_SCHEMA = 'acadus-agent-job/1';
