import path from 'node:path';
import { AcadusConfigKey } from '../config/AcadusConfig';
import { type AcadusWorkspace, ToolError, resolveSettings } from '../contracts';
import { AgentEngineRegistryKey } from '../contracts/agents';
import { NO_OPERATION, type Operation } from '../contracts/progress';
import { agentJobRecordSchema, safeParse } from '../schemas';
import { AgentRole, type AgentStatus } from '../model/agents';
import { AgentRoleResolver } from './AgentRoleResolver';

/** One job as `acadus_agent_jobs` lists it. Kotlin: `AgentJobSummary`. */
export interface AgentJobSummary {
  id: string;
  role: string;
  kind: string;
  engine: string;
  model: string | null;
  status: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  permissionProfile: string;
  costUsd: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheCreationTokens: number | null;
  changedFiles: string[] | null;
  error: string | null;
}

/** Kotlin: `AgentJobsReport`. */
export interface AgentJobsReport {
  /** Records that match the filters, before the limit. */
  matching: number;
  /** Records in `.acadus/agent-jobs/` that could not be read, and so are in no count. */
  unreadable: number;
  jobs: AgentJobSummary[];
}

/** Kotlin: `AgentEngineInfo`. */
export interface AgentEngineInfo {
  id: string;
  /** What the engine can do: completion, agentic, mcp, structured output, streaming, claude code skills. */
  capabilities: string[];
  /** Whether the engine passed its own check, or null when the call did not ask for a check. */
  available: boolean | null;
  /** What the check found, or null when no check ran. */
  detail: string | null;
}

/** Kotlin: `AgentRoleInfo`. */
export interface AgentRoleInfo {
  role: string;
  /** The engine the role runs on now, from the `.acadus/acadus.conf` file, the role table or the default. */
  engine: string;
  /** The model the role asks for, or null for the engine's own default. */
  model: string | null;
  engineInstalled: boolean;
}

/** Kotlin: `AgentEnginesReport`. */
export interface AgentEnginesReport {
  defaultEngine: string;
  engines: AgentEngineInfo[];
  roles: AgentRoleInfo[];
}

export const MAX_JOBS_LIMIT = 200;
export const AGENT_STATUSES: readonly AgentStatus[] = [
  'succeeded',
  'failed',
  'timed_out',
  'cancelled',
  'invalid_output',
];

/**
 * Reads agent job records and engine status for `acadus_agent_jobs` and `acadus_agent_engines`.
 * `jobsDir` is `.acadus/agent-jobs` of the project unless a test says otherwise. Kotlin: `AgentsOps`.
 */
export class AgentsOps {
  constructor(
    private readonly workspace: AcadusWorkspace,
    private readonly jobsDir?: string,
  ) {}

  private dir(): string {
    return this.jobsDir ?? this.workspace.resolve('.acadus', 'agent-jobs');
  }

  async jobs(role: string | null, status: string | null, limit: number): Promise<AgentJobsReport> {
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_JOBS_LIMIT) {
      throw new ToolError(`limit takes an integer from 1 to ${MAX_JOBS_LIMIT}, not ${limit}.`);
    }
    const trimmedStatus = status?.trim();
    const wantedStatus = trimmedStatus ? trimmedStatus.toLowerCase().replaceAll('-', '_') : null;
    if (wantedStatus !== null && !AGENT_STATUSES.includes(wantedStatus as AgentStatus)) {
      throw new ToolError(`Unknown status '${status}'. Statuses: ${AGENT_STATUSES.join(', ')}.`);
    }
    const trimmedRole = role?.trim();
    const wantedRole = trimmedRole ? trimmedRole : null;

    const fs = this.workspace.platform.fs;
    const dir = this.dir();
    let names: string[] = [];
    try {
      const entries = await fs.readDir(dir);
      for (const entry of entries) {
        // `<id>.summary.json` holds the implementation summary, not a job record (decision L1, FIXED)
        if (!entry.name.endsWith('.json') || entry.name.endsWith('.summary.json')) continue;
        if (entry.type === 'file') names.push(entry.name);
        else if (entry.type === 'symlink') {
          const stat = await fs.stat(path.join(dir, entry.name)).catch(() => undefined);
          if (stat?.type === 'file') names.push(entry.name);
        }
      }
    } catch {
      names = [];
    }

    let unreadable = 0;
    const records: AgentJobSummary[] = [];
    for (const name of names) {
      try {
        const parsed = safeParse(
          agentJobRecordSchema,
          JSON.parse(await fs.readText(path.join(dir, name))),
        );
        if (!parsed.ok) throw new Error('not a job record');
        records.push(summary(parsed.value));
      } catch {
        unreadable += 1;
      }
    }
    const matching = records
      .filter((r) => wantedRole === null || r.role === wantedRole)
      .filter((r) => wantedStatus === null || r.status === wantedStatus)
      .sort((a, b) => compare(b.finishedAt, a.finishedAt) || compare(b.id, a.id));
    return { matching: matching.length, unreadable, jobs: matching.slice(0, limit) };
  }

  async engines(
    check: boolean,
    only: string | null,
    operation: Operation = NO_OPERATION,
  ): Promise<AgentEnginesReport> {
    const registry = this.workspace.get(AgentEngineRegistryKey);
    const installed = registry.all();
    const wanted = only?.trim();
    let chosen = installed;
    if (wanted) {
      chosen = installed.filter((engine) => engine.id === wanted);
      if (chosen.length === 0) {
        throw new ToolError(
          `No agent engine called '${wanted}'. Installed engines: ${installed.map((e) => e.id).join(', ')}.`,
        );
      }
    }
    const config = this.workspace.get(AcadusConfigKey);
    const settings = resolveSettings((key) => this.workspace.platform.settings.get(key));

    const infos: AgentEngineInfo[] = [];
    for (const engine of chosen) {
      let status = null;
      if (check) {
        // claude-cli uses the path after conf layering; the others read their own configuration.
        const executable =
          engine.id === 'claude-cli'
            ? await config.resolveClaudeCliPath(settings.claudeCliExecutable)
            : undefined;
        status = await engine.check(executable, operation);
      }
      infos.push({
        id: engine.id,
        capabilities: [...engine.capabilities].map((c) => c.replaceAll('_', ' ')),
        available: status?.available ?? null,
        detail: status?.detail ?? null,
      });
    }

    const resolver = new AgentRoleResolver(this.workspace);
    const ids = new Set(installed.map((engine) => engine.id));
    const roles: AgentRoleInfo[] = [];
    for (const role of AgentRole.ALL) {
      const resolved = await resolver.resolve(role);
      roles.push({
        role,
        engine: resolved.engineId,
        model: resolved.model,
        engineInstalled: ids.has(resolved.engineId),
      });
    }
    return { defaultEngine: await resolver.defaultEngine(), engines: infos, roles };
  }
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function summary(r: ReturnType<typeof agentJobRecordSchema.parse>): AgentJobSummary {
  return {
    id: r.id,
    role: r.role,
    kind: r.kind,
    engine: r.engine,
    model: r.model ?? null,
    status: r.status,
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
    durationMs: r.durationMs,
    permissionProfile: r.permissionProfile,
    costUsd: r.costUsd ?? null,
    inputTokens: r.inputTokens ?? null,
    outputTokens: r.outputTokens ?? null,
    cacheReadTokens: r.cacheReadTokens ?? null,
    cacheCreationTokens: r.cacheCreationTokens ?? null,
    changedFiles: r.changedFiles ?? null,
    error: r.error ?? null,
  };
}
