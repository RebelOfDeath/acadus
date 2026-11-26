import type { AcadusWorkspace, ProcessResult } from '../../contracts';
import { resolveSettings } from '../../contracts/resolveSettings';
import type { AgentEngine } from '../../contracts/agents';
import type { Operation } from '../../contracts/progress';
import type {
  AgentCapability,
  AgentJob,
  AgentPermissions,
  AgentResult,
  AgentUsage,
  EngineStatus,
  McpServerConfig,
  PermissionProfile,
} from '../../model/agents';
import { CompletableAgentHandle } from '../CompletableAgentHandle';
import { normalizeJob } from '../AgentJob';
import { ClaudeCli, type ClaudeCommand } from './ClaudeCli';

const VERSION_TIMEOUT_MS = 5_000;
const PROBE_TIMEOUT_MS = 60_000;

export interface ClaudeCliEngineOptions {
  /** Test hook: how long `--version` may take. Default 5000. */
  versionTimeoutMs?: number;
  /** Test hook: how long the headless probe call may take. Default 60000. */
  probeTimeoutMs?: number;
}

function firstLine(text: string): string | undefined {
  return text.split(/\r?\n/).find((line) => line.trim() !== '');
}

function unavailable(version: string | null, reason: string): EngineStatus {
  return { available: false, version, reason, detail: reason };
}

/**
 * Runs jobs with the Claude Code CLI in headless print mode (`claude -p`). Kotlin: `ClaudeCliEngine`.
 *
 * How a job becomes flags:
 * - the prompt, `--output-format json`, `--strict-mcp-config` and `--no-session-persistence` always
 * - `systemPrompt` as `--system-prompt`, the resolved model as `--model`
 * - a COMPLETION job gets `--tools ""`: no tool use at all
 * - an AGENTIC job with `edit-workspace` or `edit-and-run` gets `--permission-mode bypassPermissions`, which
 *   is what the template migration ran with. The jobs rely on their workspace being a copy or a branch.
 *   `read-only` adds nothing, so the CLI's headless default applies
 * - the profile's tool rules, as `--disallowedTools` (a deny rule holds in every permission mode, including
 *   bypassPermissions): `read-only` denies `Edit`, `Write`, `NotebookEdit` and `Bash`, `edit-workspace`
 *   denies `Bash`, `edit-and-run` denies nothing ({@link ClaudeCliEngine.profileDenies}). A job lifts a
 *   profile rule by allowing a tool of that name, so allowing `Bash(git status)` leaves `Bash` usable for
 *   that pattern ({@link ClaudeCliEngine.deniedFor})
 * - explicit allowed and denied tools as `--allowedTools` and `--disallowedTools`
 * - MCP servers as `--mcp-config` with a JSON document (`--strict-mcp-config` keeps every other server out).
 *   A header value such as `Bearer ${ACADUS_MCP_TOKEN}` stays a reference, which Claude Code expands from
 *   the child's environment (`job.env`), so a token never appears in the command line
 * - limits as `--max-turns` and `--max-budget-usd`; the timeout is applied by the agent service
 * - the workspace as the process's working directory
 *
 * `--output-format json` returns only a final envelope, so this engine emits its text and usage events
 * once, when the job ends, and does not claim the streaming capability.
 */
export class ClaudeCliEngine implements AgentEngine {
  static readonly ID = 'claude-cli';

  readonly id = ClaudeCliEngine.ID;

  readonly capabilities: ReadonlySet<AgentCapability> = new Set<AgentCapability>([
    'completion',
    'agentic',
    'mcp',
    'claude_code_skills',
  ]);

  private readonly versionTimeoutMs: number;
  private readonly probeTimeoutMs: number;

  constructor(
    private readonly workspace: AcadusWorkspace,
    options: ClaudeCliEngineOptions = {},
  ) {
    this.versionTimeoutMs = options.versionTimeoutMs ?? VERSION_TIMEOUT_MS;
    this.probeTimeoutMs = options.probeTimeoutMs ?? PROBE_TIMEOUT_MS;
  }

  private executableFor(override: string | null | undefined): string {
    if (override !== null && override !== undefined && override.trim() !== '') return override;
    return resolveSettings((key) => this.workspace.platform.settings.get(key)).claudeCliExecutable;
  }

  async check(executable?: string | null, operation?: Operation): Promise<EngineStatus> {
    const cli = this.executableFor(executable);
    const { process } = this.workspace.platform;
    const token = operation?.token;

    const versionRun = await process.run({
      argv: [cli, '--version'],
      timeoutMs: this.versionTimeoutMs,
      token,
    });
    const versionLine = firstLine(versionRun.stdout) ?? firstLine(versionRun.stderr);
    if (versionRun.startError || versionRun.exitCode !== 0 || versionLine === undefined) {
      return unavailable(null, `${cli} not found on PATH`);
    }
    const version = versionLine.trim();

    const command = ClaudeCli.buildCommand({
      cliPath: cli,
      prompt: 'Reply with the single word OK and nothing else.',
    });
    const probe = await process.run({
      argv: command.argv,
      timeoutMs: this.probeTimeoutMs,
      token,
    });
    if (probe.startError) {
      return unavailable(
        version,
        `${version}, but a headless call could not be run: ${probe.startError.message}`,
      );
    }
    if (probe.timedOut) {
      return unavailable(
        version,
        `${version}, but a headless call timed out after ${Math.trunc(this.probeTimeoutMs / 1000)}s`,
      );
    }
    if (probe.exitCode !== 0) {
      const detail = (probe.stderr.trim() !== '' ? probe.stderr : probe.stdout).slice(0, 200);
      return unavailable(
        version,
        `${version}, but a headless call failed (exit ${probe.exitCode}): ${detail}`,
      );
    }
    const envelope = ClaudeCli.parse(probe.stdout);
    if (!envelope) {
      return unavailable(
        version,
        `${version}, but returned an unparseable response: ${probe.stdout.slice(0, 200)}`,
      );
    }
    if (envelope.isError) {
      const text = envelope.result.trim() === '' ? 'unknown error' : envelope.result;
      return unavailable(version, `${version}, but returned an error: ${text.slice(0, 200)}`);
    }
    return {
      available: true,
      version,
      reason: null,
      detail: `${version}, and a headless call succeeded`,
    };
  }

  submit(job: AgentJob, resolvedModel: string | null, _workspace?: AcadusWorkspace | null) {
    const normalized = normalizeJob(job);
    const handle = new CompletableAgentHandle(normalized.id);
    const { process, log } = this.workspace.platform;

    let running;
    try {
      const command = this.commandFor(normalized, resolvedModel);
      running = process.spawn({
        argv: command.argv,
        cwd: command.cwd,
        env: normalized.env,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.info(`claude-cli could not start for job ${normalized.id}: ${message}`);
      handle.complete({
        status: 'failed',
        text: '',
        error: `Claude Code invocation failed: ${message}`,
        engineUnavailable: true,
      });
      return handle;
    }

    handle.onCancel(() => running.kill());
    void running.result.then(
      (output) => {
        if (output.startError) {
          log.info(
            `claude-cli could not start for job ${normalized.id}: ${output.startError.message}`,
          );
          handle.complete({
            status: 'failed',
            text: '',
            error: `Claude Code invocation failed: ${output.startError.message}`,
            engineUnavailable: true,
          });
          return;
        }
        handle.complete(this.toResult(output, handle));
      },
      (error: unknown) => {
        handle.complete({
          status: 'failed',
          text: '',
          error: `Claude Code invocation failed: ${error instanceof Error ? error.message : String(error)}`,
        });
      },
    );
    return handle;
  }

  private toResult(output: ProcessResult, handle: CompletableAgentHandle): AgentResult {
    const envelope = ClaudeCli.parse(output.stdout);
    let usage: AgentUsage | null = null;
    if (envelope) {
      const candidate: AgentUsage = {
        inputTokens: envelope.usage?.inputTokens ?? null,
        outputTokens: envelope.usage?.outputTokens ?? null,
        costUsd: envelope.totalCostUsd,
        turns: envelope.numTurns,
      };
      if (
        candidate.inputTokens !== null ||
        candidate.outputTokens !== null ||
        candidate.costUsd !== null ||
        candidate.turns !== null
      ) {
        usage = candidate;
      }
    }
    if (usage) handle.emit({ type: 'usage', usage });

    const exit =
      output.exitCode === null ? `signal ${output.signal ?? 'unknown'}` : String(output.exitCode);
    if (envelope?.isError) {
      return {
        status: 'failed',
        text: '',
        error: envelope.result.trim() === '' ? 'claude CLI reported an error' : envelope.result,
        usage,
      };
    }
    if (output.exitCode !== 0) {
      const detail = output.stderr.trim() !== '' ? output.stderr : output.stdout;
      return { status: 'failed', text: '', error: `claude CLI exited ${exit}: ${detail}`, usage };
    }
    if (!envelope) {
      const detail = output.stderr.trim() !== '' ? output.stderr : output.stdout;
      return {
        status: 'failed',
        text: '',
        error: `could not parse claude CLI output (exit ${exit}): ${detail}`,
      };
    }
    handle.emit({ type: 'text', text: envelope.result });
    return { status: 'succeeded', text: envelope.result, usage, transcript: null };
  }

  /** The command for `job`. Public so tests can pin the flags each caller gets. */
  commandFor(job: AgentJob, resolvedModel: string | null): ClaudeCommand {
    const normalized = normalizeJob(job);
    const completion = normalized.kind === 'completion';
    const bypass = !completion && normalized.permissions.profile !== 'read-only';

    const extra: string[] = [];
    if (normalized.permissions.allowedTools.length > 0) {
      extra.push('--allowedTools', normalized.permissions.allowedTools.join(','));
    }
    const denied = completion
      ? normalized.permissions.deniedTools
      : ClaudeCliEngine.deniedFor(normalized.permissions);
    if (denied.length > 0) extra.push('--disallowedTools', denied.join(','));
    if (normalized.mcp.length > 0)
      extra.push('--mcp-config', ClaudeCliEngine.mcpConfigJson(normalized.mcp));
    if (normalized.limits.maxTurns !== undefined && normalized.limits.maxTurns !== null)
      extra.push('--max-turns', String(normalized.limits.maxTurns));
    if (normalized.limits.maxCostUsd !== undefined && normalized.limits.maxCostUsd !== null) {
      extra.push('--max-budget-usd', String(normalized.limits.maxCostUsd));
    }

    const jobModel = normalized.model?.trim() ? normalized.model : null;
    const roleModel = resolvedModel?.trim() ? resolvedModel : null;
    return ClaudeCli.buildCommand({
      cliPath: this.executableFor(normalized.executable),
      prompt: normalized.prompt,
      systemPrompt: normalized.systemPrompt,
      model: jobModel ?? roleModel,
      tools: completion ? '' : undefined,
      workDirectory: normalized.workspace,
      permissionMode: bypass ? 'bypassPermissions' : null,
      extraArgs: extra,
    });
  }

  /**
   * The tools an agentic job may not use: the profile's rules minus those the job allows by name, then the
   * job's own denied tools, without repeats.
   */
  static deniedFor(permissions: AgentPermissions): string[] {
    const allowedNames = new Set(
      permissions.allowedTools.map((tool) => (tool.split('(')[0] ?? tool).trim()),
    );
    const profileDenied = ClaudeCliEngine.profileDenies(permissions.profile).filter(
      (tool) => !allowedNames.has(tool),
    );
    return [...new Set([...profileDenied, ...permissions.deniedTools])];
  }

  /** Tools each permission profile denies in an agentic job. */
  static profileDenies(profile: PermissionProfile): string[] {
    switch (profile) {
      case 'read-only':
        return ['Edit', 'Write', 'NotebookEdit', 'Bash'];
      case 'edit-workspace':
        return ['Bash'];
      case 'edit-and-run':
        return [];
    }
  }

  /** The JSON document `--mcp-config` takes: `{"mcpServers": {name: {...}}}`. */
  static mcpConfigJson(servers: readonly McpServerConfig[]): string {
    const entries: Record<string, unknown> = {};
    for (const server of servers) {
      if (server.type === 'stdio') {
        const entry: Record<string, unknown> = { command: server.command, args: server.args };
        if (Object.keys(server.env).length > 0) entry['env'] = server.env;
        entries[server.name] = entry;
      } else {
        const entry: Record<string, unknown> = { type: 'http', url: server.url };
        if (server.headers && Object.keys(server.headers).length > 0)
          entry['headers'] = server.headers;
        entries[server.name] = entry;
      }
    }
    return JSON.stringify({ mcpServers: entries });
  }
}
