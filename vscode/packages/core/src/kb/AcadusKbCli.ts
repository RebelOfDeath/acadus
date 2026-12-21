import path from 'node:path';
import {
  type CancellationToken,
  type Environment,
  type ProcessResult,
  type ProcessRunner,
} from '../contracts';
import { type JsonObject, contentOrNull, parseJsonObject } from './jsonAccess';

/**
 * The invocation contract for the acadus-kb CLI. Every command takes the knowledge base as an explicit
 * `--kb`, since acadus-kb only searches upward from its working directory and would never find
 * `<project>/literature/acadus-kb.toml` from the project root. With `-q` every command prints exactly one
 * JSON line, which {@link parseKbResult} reads. Kotlin: `adapters/kb/AcadusKbCli.kt`.
 */

/** The first version with per-port web cookies, `agent install --scope local`, and `add --plan`. */
export const KB_MIN_VERSION = '1.1.0';

/**
 * The first version with `[[upstreams]]`, `pull`, and the org server's API. Needed only when a project
 * connects to a server or subscribes to shared knowledge bases; a project that uses one local knowledge
 * base keeps working with {@link KB_MIN_VERSION}.
 */
export const KB_MIN_VERSION_SERVER = '2.0.0';

/** The first version with `cite-check`, which the Check Citations command and the `acadus_check_citations` tool run. */
export const KB_MIN_VERSION_CITE_CHECK = '2.2.0';

/** What the CLI is called inside a container or on a remote host reached by a command prefix. */
export const KB_REMOTE_EXECUTABLE = 'acadus-kb';

export const KB_INSTALL_COMMAND = 'uv tool install acadus-kb';

/** Timeouts of the Kotlin service, in milliseconds. */
export const KB_SETUP_TIMEOUT_MS = 120_000;
export const KB_PULL_TIMEOUT_MS = 10 * 60 * 1000;
export const KB_PLAN_TIMEOUT_MS = 300_000;
export const KB_LONG_TIMEOUT_MS = 6 * 60 * 60 * 1000;
export const KB_CITE_TIMEOUT_MS = 30 * 60 * 1000;
/** `--version`, `--help` probes. */
export const KB_PROBE_TIMEOUT_MS = 20_000;

/** The outcome of one command: its exit code and the final JSON line, when it printed one. Kotlin: `AcadusKbCli.Result`. */
export class AcadusKbResult {
  constructor(
    /** `null` when the process never ran or a signal ended it. */
    readonly exitCode: number | null,
    readonly json: JsonObject | undefined,
    readonly stdout: string,
    readonly stderr: string,
    readonly timedOut = false,
    /** Set when the process could not start (`ENOENT`, `EACCES`, ...). */
    readonly startError?: string,
    readonly cancelled = false,
  ) {}

  get status(): string | undefined {
    return this.string('status');
  }

  /** Not timed out, exit code 0, and acadus-kb did not say `failure`. */
  get ok(): boolean {
    return !this.timedOut && this.exitCode === 0 && this.status !== 'failure';
  }

  string(key: string): string | undefined {
    return contentOrNull(this.json?.[key]);
  }

  /** What to tell the user when the command did not succeed. */
  failureMessage(): string {
    const fromJson = this.string('error') ?? this.string('reason');
    if (fromJson !== undefined) return fromJson;
    const lastStderr = this.stderr
      .trim()
      .split('\n')
      .map((line) => line.replace(/\r$/, ''))
      .filter((line) => line.trim() !== '')
      .pop();
    if (lastStderr !== undefined) return lastStderr;
    if (this.timedOut) return 'the command timed out';
    if (this.startError !== undefined) return this.startError;
    if (this.cancelled) return 'the command was cancelled';
    return `exit code ${this.exitCode ?? 'unknown'}`;
  }
}

/** The last non-blank stdout line, when it starts with `{` and parses as a JSON object. */
export function lastJsonLine(stdout: string): JsonObject | undefined {
  const lines = stdout.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = (lines[i] ?? '').trim();
    if (line === '') continue;
    return line.startsWith('{') ? parseJsonObject(line) : undefined;
  }
  return undefined;
}

export function parseKbResult(result: ProcessResult): AcadusKbResult {
  return new AcadusKbResult(
    result.exitCode,
    lastJsonLine(result.stdout),
    result.stdout,
    result.stderr,
    result.timedOut,
    result.startError?.message,
    result.cancelled,
  );
}

export interface KbCommandOptions {
  /** The executable (a path, or the plain name for a command connection). */
  executable: string;
  /** The knowledge base as `--kb` takes it; omitted for `init` and `--version`. */
  kbRoot?: string | undefined;
  /** What follows `-q`. */
  args: readonly string[];
  /** A command that runs the CLI somewhere else, such as `docker exec -i NAME` or `ssh HOST`. */
  prefix?: readonly string[];
}

/** `[prefix...] <executable> [--kb <folder>] -q <args...>`. */
export function kbArgv(options: KbCommandOptions): string[] {
  const argv: string[] = [...(options.prefix ?? []), options.executable];
  if (options.kbRoot !== undefined) argv.push('--kb', options.kbRoot);
  argv.push('-q', ...options.args);
  return argv;
}

export interface RunKbOptions extends KbCommandOptions {
  /** Working directory: the knowledge base folder for folder connections, the project for `agent install`. */
  cwd?: string | undefined;
  /**
   * Added to the child process's environment only, which is how access tokens reach the CLI: never as an
   * argument, since arguments show up in process listings and logs.
   */
  env?: Readonly<Record<string, string>> | undefined;
  timeoutMs: number;
  token?: CancellationToken | undefined;
}

/** Runs one command and reads its result. Never rejects. */
export async function runKb(
  process: ProcessRunner,
  options: RunKbOptions,
): Promise<AcadusKbResult> {
  const env = options.env && Object.keys(options.env).length > 0 ? options.env : undefined;
  const result = await process.run({
    argv: kbArgv(options),
    ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
    ...(env ? { env } : {}),
    timeoutMs: options.timeoutMs,
    ...(options.token ? { token: options.token } : {}),
  });
  return parseKbResult(result);
}

/**
 * Resolves the configured executable: a value with a path separator as a path that must be executable, a
 * bare name through the login shell's `PATH`, then uv's default tool directory (`~/.local/bin`), which an
 * editor started from the Dock may not have on its `PATH`.
 */
export async function resolveKbExecutable(
  process: ProcessRunner,
  env: Environment,
  configured: string,
): Promise<string | undefined> {
  const name = configured.trim() === '' ? 'acadus-kb' : configured.trim();
  const separator = env.platform === 'win32' ? /[\\/]/ : /\//;
  if (separator.test(name)) return process.findExecutable(name);
  const uvTool = (env.platform === 'win32' ? path.win32 : path.posix).join(
    env.homeDir,
    '.local',
    'bin',
  );
  return process.findExecutable(name, { extraDirs: [uvTool] });
}

/** `acadus-kb --version` prints `acadus-kb 1.1.0`; `undefined` when the executable does not run. */
export async function kbVersion(
  process: ProcessRunner,
  executable: string,
  prefix: readonly string[] = [],
): Promise<string | undefined> {
  const result = await process.run({
    argv: [...prefix, executable, '--version'],
    timeoutMs: KB_PROBE_TIMEOUT_MS,
  });
  if (result.exitCode !== 0 || result.timedOut || result.cancelled) return undefined;
  const text = result.stdout.trim();
  const stripped = (text.startsWith('acadus-kb') ? text.slice('acadus-kb'.length) : text).trim();
  return stripped === '' ? undefined : stripped;
}

/**
 * Whether the installed CLI has the subcommand `name`, probed with `name --help`, which every argparse
 * subcommand answers with exit code 0 and an unknown one with 2. Keyed on the command, not the version,
 * since a build can carry a version number before it has every command of that release.
 */
export async function kbHasCommand(
  process: ProcessRunner,
  executable: string,
  name: string,
  prefix: readonly string[] = [],
): Promise<boolean> {
  const result = await process.run({
    argv: [...prefix, executable, name, '--help'],
    timeoutMs: KB_PROBE_TIMEOUT_MS,
  });
  return result.exitCode === 0 && !result.timedOut;
}

/** Whether `<args> --help` of the installed CLI mentions `text` (an option name, say): a probe by behaviour, not by version. */
export async function kbHelpMentions(
  process: ProcessRunner,
  executable: string,
  args: readonly string[],
  text: string,
  prefix: readonly string[] = [],
): Promise<boolean> {
  const result = await process.run({
    argv: [...prefix, executable, ...args, '--help'],
    timeoutMs: KB_PROBE_TIMEOUT_MS,
  });
  return result.exitCode === 0 && !result.timedOut && result.stdout.includes(text);
}

/** Numeric comparison of dotted versions; a non-numeric suffix such as `rc1` on a part is ignored. */
export function isVersionAtLeast(version: string, minimum: string): boolean {
  const parts = (v: string): number[] =>
    v.split('.').map((part) => {
      const digits = /^\d*/.exec(part)?.[0] ?? '';
      return digits === '' ? 0 : Number(digits);
    });
  const a = parts(version);
  const b = parts(minimum);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return true;
}
