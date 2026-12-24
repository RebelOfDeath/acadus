import type { AcadusWorkspace } from '../contracts';
import {
  AgentEngineRegistryKey,
  type AgentEngine,
  type AgentService,
  type ResolvedRole,
} from '../contracts/agents';
import { NO_OPERATION, type Operation } from '../contracts/progress';
import { AcadusConfigKey } from '../config/AcadusConfig';
import {
  AGENT_JOB_RECORD_SCHEMA,
  type AgentCapability,
  type AgentJob,
  type AgentJobRecord,
  type AgentResult,
  type JsonValue,
} from '../model';
import { type NormalizedAgentJob, jobModel, normalizeJob } from './AgentJob';
import { javaInstant, redactSecrets, writeAgentJobRecord } from './AgentJobRecords';
import { AgentRoleResolver, FALLBACK_ENGINE } from './AgentRoleResolver';
import { extractJsonReply, parseSchema, validateJsonSchema } from './JsonSchemaSubset';
import { agentMessages } from './messages';

export interface AgentServiceOptions {
  /** Where job records go; `null` skips writing them. Default `<project>/.acadus/agent-jobs`. */
  recordsDir?: () => string | null;
  /** The secrets to scrub from a record's error text. Default: the AI API key. */
  secrets?: () => Promise<string[]>;
  /**
   * Run real engines even when `ACADUS_FORBID_REAL_ENGINES=1`. For tests that drive an engine against a
   * stand-in program (a script that prints what `claude` prints) or a local server, and for the opt-in
   * real-agent test. Never set it anywhere else.
   */
  allowRealEngines?: boolean;
}

/** The variable that makes the service refuse every real engine. Set for every test run and launcher. */
export const FORBID_REAL_ENGINES_ENV = 'ACADUS_FORBID_REAL_ENGINES';

/** The engines that reach a model: a process of a paid CLI, or a network request. */
export const REAL_ENGINE_IDS: readonly string[] = [
  'claude-cli',
  'codex-cli',
  'openai-compatible',
  'vscode-lm',
];

/** True for an engine that never reaches a model: a test double that says so with `isFake`. */
function isFakeEngine(engine: AgentEngine): boolean {
  return (engine as { isFake?: unknown }).isFake === true;
}

/**
 * The one way the extension calls a model or an agent. A caller describes an {@link AgentJob}; this service
 * picks the engine and model from settings, refuses a job the engine cannot satisfy, runs it with one
 * timeout and cancellation behaviour, checks a structured reply against its schema, and writes a record of
 * the job. Nothing here throws to the caller: every problem is an {@link AgentResult}. Kotlin: `AgentService`.
 */
export class AgentServiceImpl implements AgentService {
  private readonly resolver: AgentRoleResolver;
  private readonly options: AgentServiceOptions;

  constructor(
    private readonly workspace: AcadusWorkspace,
    options: AgentServiceOptions = {},
  ) {
    this.resolver = new AgentRoleResolver(workspace);
    this.options = options;
  }

  private get registry() {
    return this.workspace.get(AgentEngineRegistryKey);
  }

  resolve(role: string): Promise<ResolvedRole> {
    return this.resolver.resolve(role);
  }

  async run(job: AgentJob, operation: Operation = NO_OPERATION): Promise<AgentResult> {
    const { clock, log } = this.workspace.platform;
    const startedAt = clock.now();
    const normalized = normalizeJob(job, startedAt);
    let resolved: ResolvedRole;
    try {
      resolved = await this.resolve(normalized.role);
    } catch {
      resolved = { role: normalized.role, engineId: FALLBACK_ENGINE, model: null };
    }
    const model = jobModel(normalized) ?? resolved.model;

    let result: AgentResult;
    try {
      result = await this.execute(normalized, resolved, model, operation);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.warn(`Agent job ${normalized.id} (${normalized.role}) failed unexpectedly: ${message}`);
      result = {
        status: 'failed',
        text: '',
        error: agentMessages.threw(resolved.engineId, message || 'Error'),
      };
    }

    await this.writeRecord(normalized, resolved, model, result, startedAt, clock.now());
    return result;
  }

  private async execute(
    job: NormalizedAgentJob,
    resolved: ResolvedRole,
    model: string | null,
    operation: Operation,
  ): Promise<AgentResult> {
    const registry = this.registry;
    const engine = registry.find(resolved.engineId);
    if (!engine) {
      const absent = registry.absentReason(resolved.engineId);
      if (absent !== undefined) {
        return {
          status: 'failed',
          text: '',
          error: agentMessages.engineUnavailable(resolved.engineId, absent, job.role),
        };
      }
      return {
        status: 'failed',
        text: '',
        error: agentMessages.engineNotInstalled(
          resolved.engineId,
          job.role,
          registry.ids().join(', '),
        ),
      };
    }

    if (
      REAL_ENGINE_IDS.includes(engine.id) &&
      !isFakeEngine(engine) &&
      !this.options.allowRealEngines &&
      this.realEnginesForbidden()
    ) {
      return {
        status: 'failed',
        text: '',
        error: agentMessages.realEngineForbidden(engine.id, FORBID_REAL_ENGINES_ENV),
      };
    }

    const missing = missingCapabilities(job, engine);
    if (missing.length > 0) {
      return {
        status: 'failed',
        text: '',
        error: agentMessages.missingCapabilities(
          engine.id,
          job.role,
          missing.map((name) => name.replaceAll('_', ' ')).join(', '),
        ),
      };
    }

    let schema: { value: JsonValue } | undefined;
    if (job.output.type === 'json-schema') {
      schema = parseSchema(job.output.schema);
      if (!schema) {
        return { status: 'failed', text: '', error: agentMessages.invalidSchema(job.role) };
      }
    }

    const handle = engine.submit(job, model, this.workspace);
    const raw = await handle.wait({
      token: operation.token,
      timeoutMs: job.limits.timeoutMs ?? null,
    });

    let withEngineContext = raw;
    if (raw.engineUnavailable) {
      withEngineContext = {
        ...raw,
        error: agentMessages.engineUnavailable(engine.id, raw.error ?? '', job.role),
      };
    } else if (raw.status === 'failed' && (raw.error ?? '').trim() === '') {
      withEngineContext = { ...raw, error: agentMessages.failed(engine.id) };
    }
    if (!schema || withEngineContext.status !== 'succeeded') return withEngineContext;
    return checkOutput(withEngineContext, schema.value);
  }

  private realEnginesForbidden(): boolean {
    const set = (value: string | undefined) => value !== undefined && value !== '' && value !== '0';
    return (
      set(this.workspace.platform.env.getEnv(FORBID_REAL_ENGINES_ENV)) ||
      set(process.env[FORBID_REAL_ENGINES_ENV])
    );
  }

  private async resolveSecrets(): Promise<string[]> {
    try {
      if (this.options.secrets) return await this.options.secrets();
      const key = await this.workspace.get(AcadusConfigKey).resolveApiKey();
      return key ? [key] : [];
    } catch {
      return [];
    }
  }

  private recordsDir(): string | null {
    if (this.options.recordsDir) return this.options.recordsDir();
    return this.workspace.resolve('.acadus', 'agent-jobs');
  }

  private async writeRecord(
    job: NormalizedAgentJob,
    resolved: ResolvedRole,
    model: string | null,
    result: AgentResult,
    startedAt: number,
    finishedAt: number,
  ): Promise<void> {
    try {
      const dir = this.recordsDir();
      if (dir === null) return;
      const secrets = await this.resolveSecrets();
      const record: AgentJobRecord = {
        schema: AGENT_JOB_RECORD_SCHEMA,
        id: job.id,
        role: job.role,
        kind: job.kind,
        engine: resolved.engineId,
        model,
        promptTemplateId: job.promptTemplate?.id ?? null,
        promptTemplateVersion: job.promptTemplate?.version ?? null,
        permissionProfile: job.permissions.profile,
        workspace: job.workspace ?? null,
        mcpServers: job.mcp.map((server) => server.name),
        status: result.status,
        startedAt: javaInstant(startedAt),
        finishedAt: javaInstant(finishedAt),
        durationMs: finishedAt - startedAt,
        inputTokens: result.usage?.inputTokens ?? null,
        outputTokens: result.usage?.outputTokens ?? null,
        cacheReadTokens: result.usage?.cacheReadTokens ?? null,
        cacheCreationTokens: result.usage?.cacheCreationTokens ?? null,
        costUsd: result.usage?.costUsd ?? null,
        turns: result.usage?.turns ?? null,
        changedFiles: result.changedFiles ?? null,
        transcript: result.transcript ?? null,
        error: redactSecrets(result.error, secrets),
      };
      await writeAgentJobRecord(this.workspace.platform.fs, dir, record);
    } catch (error) {
      this.workspace.platform.log.warn(
        `Could not write the record of agent job ${job.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

function checkOutput(result: AgentResult, schema: JsonValue): AgentResult {
  const value = extractJsonReply(result.text);
  if (!value) {
    return { ...result, status: 'invalid_output', error: agentMessages.noJson };
  }
  const violations = validateJsonSchema(schema, value.value);
  if (violations.length > 0) {
    return {
      ...result,
      status: 'invalid_output',
      error: agentMessages.schemaViolation(violations.join('; ')),
    };
  }
  return { ...result, parsed: value.value };
}

function missingCapabilities(job: NormalizedAgentJob, engine: AgentEngine): AgentCapability[] {
  const required = new Set<AgentCapability>();
  required.add(job.kind === 'completion' ? 'completion' : 'agentic');
  if (job.mcp.length > 0) required.add('mcp');
  for (const need of job.needs) required.add(need);
  return [...required].filter((capability) => !engine.capabilities.has(capability));
}
