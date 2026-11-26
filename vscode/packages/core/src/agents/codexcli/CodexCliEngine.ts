import type { AcadusWorkspace, ProcessResult } from '../../contracts';
import type { AgentEngine } from '../../contracts/agents';
import { bearerTokenEnvVar } from '../../contracts/mcp';
import type { Operation } from '../../contracts/progress';
import { resolveSettings } from '../../contracts/resolveSettings';
import type {
  AgentCapability,
  AgentJob,
  EngineStatus,
  McpServerConfig,
  PermissionProfile,
} from '../../model/agents';
import { type NormalizedAgentJob, normalizeJob } from '../AgentJob';
import { CompletableAgentHandle } from '../CompletableAgentHandle';
import { SchemaPrompt } from '../SchemaPrompt';
import { CodexEventParser, codexErrorText } from './CodexEventParser';

const VERSION_TIMEOUT_MS = 10_000;
const LOGIN_TIMEOUT_MS = 20_000;
const BARE_KEY = /^[A-Za-z0-9_-]+$/;
const UNKNOWN_SUBCOMMAND =
  /unrecogni[sz]ed|unexpected argument|no such command|unknown (sub)?command/i;

export interface CodexCliEngineOptions {
  /** Test hook: how long `--version` may take. Default 10000. */
  versionTimeoutMs?: number;
  /** Test hook: how long `login status` may take. Default 20000. */
  loginTimeoutMs?: number;
}

/** What to run: the argument vector (program first) and the working directory. */
export interface CodexCommand {
  argv: string[];
  cwd: string;
}

function firstLine(text: string): string | undefined {
  return text
    .split(/\r?\n/)
    .find((line) => line.trim() !== '')
    ?.trim();
}

function unavailable(version: string | null, reason: string): EngineStatus {
  return { available: false, version, reason, detail: reason };
}

/** A TOML basic string. A JSON string with the same escapes is one. */
function toml(value: string): string {
  return JSON.stringify(value);
}

function tomlKey(key: string): string {
  return BARE_KEY.test(key) ? key : toml(key);
}

const ENV_ONLY = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/;

/**
 * Runs jobs with the OpenAI Codex CLI in non-interactive mode (`codex exec`), so a ChatGPT subscription can
 * run them. Written against codex-cli 0.157.1, the release acadus-kb's `codex-cli` provider was checked on.
 * Kotlin: `CodexCliEngine`.
 *
 * How a job becomes a command line:
 * - `codex exec --json --ephemeral --skip-git-repo-check --color never`: JSONL events on stdout, no
 *   session files kept (a transcript would hold the prompt), and no need for the workspace to be a Git
 *   repository (shadow copies are not)
 * - the prompt on stdin (`-` as the prompt argument), so a long prompt is not an argument and does not show
 *   in the process list. Codex has no system prompt flag, so a system prompt goes first in the same text,
 *   followed by a blank line. A job with a JSON Schema gets an instruction to reply in JSON
 *   ({@link SchemaPrompt}); `--output-schema` takes only OpenAI strict schemas, so the engine does not use
 *   it and the agent service validates the reply
 * - `--model` from the job or the role
 * - the sandbox from the permission profile ({@link CodexCliEngine.sandboxFor}): `read-only`
 *   `--sandbox read-only`, `edit-workspace` `--sandbox workspace-write` (writes confined to the workspace,
 *   no network), `edit-and-run` `--sandbox danger-full-access`. Codex runs `exec` without asking for
 *   approval, so the sandbox is the whole limit. It cannot deny a tool by name: a job above `read-only`
 *   with denied tools fails instead of running with a rule that is not enforced, and allowed tools are
 *   ignored
 * - `-C` and the process directory: the job's workspace, else a fresh empty directory
 * - a COMPLETION job runs in the read-only sandbox with the shell tool and web search switched off
 * - MCP servers as `-c mcp_servers.<name>.…` overrides. Servers in the user's own `config.toml` stay
 *   available, since `--ignore-user-config` would also drop the user's model provider settings. For an HTTP
 *   server whose headers hold `Authorization: Bearer ${NAME}` the override is
 *   `bearer_token_env_var="NAME"`, and the token reaches Codex through the child's environment (`job.env`)
 *
 * Events are read as they arrive, so the engine claims the streaming capability. Skills are a Claude Code
 * feature, so it does not claim `claude_code_skills`, and a job that needs them fails with the service's
 * message that names the missing capability.
 */
export class CodexCliEngine implements AgentEngine {
  static readonly ID = 'codex-cli';

  readonly id = CodexCliEngine.ID;

  readonly capabilities: ReadonlySet<AgentCapability> = new Set<AgentCapability>([
    'completion',
    'agentic',
    'mcp',
    'streaming',
  ]);

  private readonly versionTimeoutMs: number;
  private readonly loginTimeoutMs: number;

  constructor(
    private readonly workspace: AcadusWorkspace,
    options: CodexCliEngineOptions = {},
  ) {
    this.versionTimeoutMs = options.versionTimeoutMs ?? VERSION_TIMEOUT_MS;
    this.loginTimeoutMs = options.loginTimeoutMs ?? LOGIN_TIMEOUT_MS;
  }

  /** The `--sandbox` value for `profile`. */
  static sandboxFor(profile: PermissionProfile): string {
    switch (profile) {
      case 'read-only':
        return 'read-only';
      case 'edit-workspace':
        return 'workspace-write';
      case 'edit-and-run':
        return 'danger-full-access';
    }
  }

  /** The message inside an API error that Codex passes on as a JSON string, else the text's tail. */
  static errorText(message: string | null | undefined): string {
    return codexErrorText(message);
  }

  private executableFor(override: string | null | undefined): string {
    if (override !== null && override !== undefined && override.trim() !== '') return override;
    return resolveSettings((key) => this.workspace.platform.settings.get(key)).codexExecutable;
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
    const version = firstLine(versionRun.stdout) ?? firstLine(versionRun.stderr);
    if (versionRun.startError || versionRun.exitCode !== 0 || version === undefined) {
      return unavailable(null, `${cli} not found on PATH`);
    }

    const login = await process.run({
      argv: [cli, 'login', 'status'],
      timeoutMs: this.loginTimeoutMs,
      token,
    });
    if (login.startError) {
      return unavailable(
        version,
        `${version}, but \`codex login status\` could not be run: ${login.startError.message}`,
      );
    }
    const said = firstLine(login.stdout) ?? firstLine(login.stderr);
    if (login.timedOut) {
      return unavailable(
        version,
        `${version}, but \`codex login status\` timed out after ${Math.trunc(this.loginTimeoutMs / 1000)}s`,
      );
    }
    if (login.exitCode === 0) {
      const spoken =
        said === undefined ? 'logged in' : said.charAt(0).toLowerCase() + said.slice(1);
      return { available: true, version, reason: null, detail: `${version}, ${spoken}` };
    }
    // A release without the subcommand cannot tell; the job reports a login problem itself.
    if (said !== undefined && UNKNOWN_SUBCOMMAND.test(said)) {
      return { available: true, version, reason: null, detail: `${version} (login not checked)` };
    }
    return unavailable(
      version,
      `${version}, but not logged in${said === undefined ? '' : `: ${said}`}. Run \`codex login\``,
    );
  }

  submit(job: AgentJob, resolvedModel: string | null, _workspace?: AcadusWorkspace | null) {
    const normalized = normalizeJob(job);
    const handle = new CompletableAgentHandle(normalized.id);

    const refused = this.refusal(normalized);
    if (refused !== null) {
      handle.complete({ status: 'failed', text: '', error: refused });
      return handle;
    }

    void this.start(normalized, resolvedModel, handle).catch((error: unknown) => {
      handle.complete({
        status: 'failed',
        text: '',
        error: `Codex invocation failed: ${error instanceof Error ? error.message : String(error)}`,
      });
    });
    return handle;
  }

  private async start(
    job: NormalizedAgentJob,
    resolvedModel: string | null,
    handle: CompletableAgentHandle,
  ): Promise<void> {
    const { fs, process, log } = this.workspace.platform;
    const completion = job.kind === 'completion';
    let cancelled = false;
    const control: { kill?: () => void } = {};
    handle.onCancel(() => {
      cancelled = true;
      control.kill?.();
    });

    let scratch: string | null = null;
    if (completion || !job.workspace) {
      try {
        scratch = await fs.makeTempDir('acadus-codex-');
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        handle.complete({
          status: 'failed',
          text: '',
          error: `Codex invocation failed: could not create a working directory: ${message}`,
        });
        return;
      }
    }
    const workDir = completion ? scratch : (job.workspace ?? scratch);
    if (workDir === null) {
      // Not reachable: a scratch directory exists whenever the job has no workspace of its own.
      handle.complete({
        status: 'failed',
        text: '',
        error: 'Codex invocation failed: no working directory',
      });
      return;
    }
    const removeScratch = async (): Promise<void> => {
      if (scratch === null) return;
      try {
        await fs.remove(scratch, { recursive: true, force: true });
      } catch (error) {
        log.warn(
          `Could not remove ${scratch}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    };

    if (cancelled) {
      await removeScratch();
      handle.complete({ status: 'failed', text: '', error: 'stopped' });
      return;
    }

    const parser = new CodexEventParser(handle, workDir);
    void fs.realpath(workDir).then(
      (real) => {
        parser.canonicalWorkDir = real;
      },
      () => undefined,
    );

    const command = this.commandFor(job, resolvedModel, workDir);
    const running = process.spawn({
      argv: command.argv,
      cwd: command.cwd,
      env: job.env,
      // Codex waits for end of input before it starts, so the pipe is written and closed.
      stdin: this.promptFor(job),
      onStdoutLine: (line) => parser.feedLine(line),
    });
    control.kill = () => running.kill();
    if (cancelled) running.kill();

    let output: ProcessResult;
    try {
      output = await running.result;
    } catch (error) {
      await removeScratch();
      handle.complete({
        status: 'failed',
        text: '',
        error: `Codex invocation failed: ${error instanceof Error ? error.message : String(error)}`,
      });
      return;
    }
    // The scratch directory goes before the result is published, so nothing is left once the job has ended.
    await removeScratch();
    if (output.startError) {
      log.info(`codex-cli could not start for job ${job.id}: ${output.startError.message}`);
      handle.complete({
        status: 'failed',
        text: '',
        error: `Codex invocation failed: ${output.startError.message}`,
        engineUnavailable: true,
      });
      return;
    }
    handle.complete(parser.result(output.exitCode, output.stderr));
  }

  /** Why the job cannot run on this engine as the caller meant it, or `null`. */
  private refusal(job: NormalizedAgentJob): string | null {
    if (
      job.kind === 'agentic' &&
      job.permissions.profile !== 'read-only' &&
      job.permissions.deniedTools.length > 0
    ) {
      return (
        'codex-cli limits a job with a sandbox only and cannot deny tools by name, so it does not run a ' +
        `job with denied tools (${job.permissions.deniedTools.join(', ')}). Use another engine or drop the rule.`
      );
    }
    const badName = job.mcp.find((server) => !BARE_KEY.test(server.name));
    if (badName) {
      return `codex-cli needs MCP server names of letters, digits, '-' and '_'; "${badName.name}" is not one.`;
    }
    return null;
  }

  /** The text sent on stdin: the system prompt, the prompt, and the schema instruction. */
  promptFor(job: AgentJob): string {
    const body =
      job.systemPrompt && job.systemPrompt.trim() !== ''
        ? `${job.systemPrompt}\n\n${job.prompt}`
        : job.prompt;
    return SchemaPrompt.append(body, job) ?? body;
  }

  /** The command for `job`, run in `workDir`. Public so tests can pin the flags. */
  commandFor(job: AgentJob, resolvedModel: string | null, workDir: string): CodexCommand {
    const normalized = normalizeJob(job);
    const completion = normalized.kind === 'completion';
    const argv = [
      this.executableFor(normalized.executable),
      'exec',
      '--json',
      '--ephemeral',
      '--skip-git-repo-check',
      '--color',
      'never',
      '--sandbox',
      completion ? 'read-only' : CodexCliEngine.sandboxFor(normalized.permissions.profile),
      '-C',
      workDir,
    ];
    const jobModel = normalized.model?.trim() ? normalized.model : null;
    const roleModel = resolvedModel?.trim() ? resolvedModel : null;
    const model = jobModel ?? roleModel;
    if (model !== null) argv.push('--model', model);
    if (completion) argv.push('-c', 'features.shell_tool=false', '-c', 'web_search="disabled"');
    for (const server of normalized.mcp) argv.push(...CodexCliEngine.mcpOverrides(server));
    argv.push('-');
    return { argv, cwd: workDir };
  }

  /** `-c mcp_servers.<name>.<key>=<TOML value>` for each setting of `server`. */
  static mcpOverrides(server: McpServerConfig): string[] {
    const prefix = `mcp_servers.${server.name}`;
    const out: string[] = [];
    const set = (key: string, value: string): void => {
      out.push('-c', `${prefix}.${key}=${value}`);
    };
    if (server.type === 'stdio') {
      set('command', toml(server.command));
      if (server.args.length > 0) set('args', `[${server.args.map(toml).join(', ')}]`);
      const entries = Object.entries(server.env);
      if (entries.length > 0) {
        set('env', `{ ${entries.map(([k, v]) => `${tomlKey(k)} = ${toml(v)}`).join(', ')} }`);
      }
      return out;
    }
    set('url', toml(server.url));
    const bearer = bearerTokenEnvVar(server.headers);
    if (bearer !== undefined) set('bearer_token_env_var', toml(bearer));
    const fromEnv: string[] = [];
    const literal: string[] = [];
    for (const [name, value] of Object.entries(server.headers ?? {})) {
      if (name.toLowerCase() === 'authorization' && bearer !== undefined) continue;
      const reference = ENV_ONLY.exec(value.trim());
      if (reference) fromEnv.push(`${tomlKey(name)} = ${toml(reference[1] as string)}`);
      else literal.push(`${tomlKey(name)} = ${toml(value)}`);
    }
    if (fromEnv.length > 0) set('env_http_headers', `{ ${fromEnv.join(', ')} }`);
    if (literal.length > 0) set('http_headers', `{ ${literal.join(', ')} }`);
    return out;
  }
}
