import { randomBytes } from 'node:crypto';
import type {
  AgentCapability,
  AgentJob,
  AgentLimits,
  AgentOutput,
  AgentPermissions,
  McpServerConfig,
  PermissionProfile,
} from '../model/agents';

/** An {@link AgentJob} with every field the Kotlin class defaults filled in. */
export interface NormalizedAgentJob extends AgentJob {
  id: string;
  permissions: AgentPermissions;
  mcp: McpServerConfig[];
  output: AgentOutput;
  limits: AgentLimits;
  needs: AgentCapability[];
  env: Record<string, string>;
}

const pad = (value: number, width = 2): string => String(value).padStart(width, '0');

/**
 * A file-name-safe job id: the role, the local time as `yyyyMMdd'T'HHmmss`, and six random hex
 * characters. Kotlin: `AgentJob.newJobId`.
 */
export function newJobId(role: string, nowMs: number = Date.now()): string {
  const d = new Date(nowMs);
  const stamp =
    `${pad(d.getFullYear(), 4)}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
    `T${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `${role}-${stamp}-${randomBytes(3).toString('hex')}`;
}

/**
 * Fill in the defaults of a job: read-only permissions, no MCP servers, text output, no limits, no
 * needs, no environment, and a generated id. The result is a new object; `job` is not changed.
 */
export function normalizeJob(job: AgentJob, nowMs?: number): NormalizedAgentJob {
  const blankId = job.id === undefined || job.id === '';
  return {
    ...job,
    id: blankId ? newJobId(job.role, nowMs) : (job.id as string),
    permissions: job.permissions ?? { profile: 'read-only', allowedTools: [], deniedTools: [] },
    mcp: job.mcp ?? [],
    output: job.output ?? { type: 'text' },
    limits: job.limits ?? {},
    needs: job.needs ?? [],
    env: job.env ?? {},
  };
}

/** Build a normalized job from its required parts and any overrides. */
export function newAgentJob(
  parts: Pick<AgentJob, 'role' | 'kind' | 'prompt'> & Partial<AgentJob>,
  nowMs?: number,
): NormalizedAgentJob {
  return normalizeJob(parts, nowMs);
}

/** The profile name as written in job records and shown to people. Kotlin: `name.lowercase().replace('_', '-')`. */
export function profileName(profile: PermissionProfile): string {
  return profile;
}

/** The model a job names itself, trimmed, or `null` when blank. */
export function jobModel(job: AgentJob): string | null {
  const model = job.model?.trim();
  return model ? model : null;
}
