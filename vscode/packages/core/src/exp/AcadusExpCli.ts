import path from 'node:path';
import { type CancellationToken, NEVER_CANCELLED } from '../contracts/cancellation';
import type { ProcessResult } from '../contracts/process';
import { resolveSettings } from '../contracts/resolveSettings';
import type { AcadusWorkspace } from '../contracts/workspace';
import { serviceKey } from '../contracts/workspace';
import type { JsonObject } from '../model/json';
import { kotlinLines, kotlinTrim } from '../runformat/kotlinText';
import { exitCodeOf } from '../exec/exitCode';
import { getString, lastJsonLine } from './jsonAccess';

/**
 * The invocation contract for the acadus-exp CLI (`docs/agents/exp/cli.md` of acadus-exp). Every command is run as
 * `acadus-exp -q --project ROOT <args>`: `-q` makes the last line of stdout the command's JSON, which
 * {@link lastJsonLine} reads, and `--project` names the project explicitly so that the working directory does not
 * matter. Kotlin: `adapters/exp/AcadusExpCli.kt`.
 */

export const ACADUS_EXP_EXECUTABLE = 'acadus-exp';
export const ACADUS_EXP_PACKAGE = 'acadus-exp';
export const ACADUS_EXP_INSTALL_COMMAND = `uv tool install ${ACADUS_EXP_PACKAGE}`;
export const ACADUS_EXP_UPGRADE_COMMAND = `uv tool upgrade ${ACADUS_EXP_PACKAGE}`;

/** The first acadus-exp that reads the run kinds `r`, `julia`, `matlab`, `octave` and `stata` and `build` and `toolchain` of `command`. */
export const ACADUS_EXP_LANGUAGES_MINIMUM = '0.3.0';

/** The sentence added to a manifest problem that an acadus-exp older than 0.3.0 reports for a newer kind or field. Kotlin: `AcadusExpCli.UPGRADE_HINT`. */
export const ACADUS_EXP_UPGRADE_HINT = `This needs acadus-exp ${ACADUS_EXP_LANGUAGES_MINIMUM} or later. Upgrade with ${ACADUS_EXP_UPGRADE_COMMAND}.`;

/** What acadus-exp 0.2.0 says about a run kind or a `command` field that 0.3.0 added: `has unknown kind 'r'`, `has unknown field 'build' for kind 'command'`. */
const NEWER_THAN_INSTALLED =
  /has unknown kind '(?:r|julia|matlab|octave|stata)'|has unknown field '(?:build|toolchain)' for kind 'command'/;

/** `message` with {@link ACADUS_EXP_UPGRADE_HINT} when it names a kind or field only acadus-exp 0.3.0 or later reads. Kotlin: `AcadusExpCli.withUpgradeHint`. */
export function withUpgradeHint(message: string): string {
  if (!NEWER_THAN_INSTALLED.test(message) || message.includes(ACADUS_EXP_UPGRADE_HINT))
    return message;
  return `${message.replace(/[.\s]+$/, '')}. ${ACADUS_EXP_UPGRADE_HINT}`;
}

/** How an executable was found: `configured`, `PATH`, `uv tool`, or `project venv`. */
export type ExpSource = 'configured' | 'PATH' | 'uv tool' | 'project venv';

/** An executable and how it was found. */
export interface FoundExecutable {
  readonly path: string;
  readonly source: ExpSource;
}

/** `<path> (<source>)`. Kotlin: `Found.toString`. */
export function describeFound(found: FoundExecutable): string {
  return `${found.path} (${found.source})`;
}

/** The outcome of one command: its exit code and the final JSON line, when it printed one. Kotlin: `AcadusExpCli.Result`. */
export class ExpResult {
  constructor(
    /** The exit code (128 + the signal number for a process a signal ended); -1 when the process never started. */
    readonly exitCode: number,
    /** The last non-blank stdout line, when it is a JSON object. */
    readonly json: JsonObject | null,
    readonly stdout: string,
    readonly stderr: string,
    readonly timedOut = false,
    /** The process could not start (a missing or non-executable file): `acadus-exp could not start: <message>`. */
    readonly startError: string | null = null,
    /** The caller's token ended the process. */
    readonly cancelled = false,
  ) {}

  get status(): string | null {
    return this.string('status');
  }

  /** A success: a JSON line with a status that is not `failure`, and exit code 0. */
  get ok(): boolean {
    return (
      this.startError === null &&
      !this.timedOut &&
      this.exitCode === 0 &&
      this.json !== null &&
      this.status !== 'failure'
    );
  }

  string(key: string): string | null {
    return getString(this.json, key);
  }

  /** The stable failure code: `unknown-target`, `lock-held`, `run-not-found`, `host-unreachable`, ... */
  get code(): string | null {
    return this.string('code');
  }

  /** What to tell the person when the command did not succeed. */
  failureMessage(): string {
    if (this.startError !== null) return this.startError;
    if (this.timedOut) return 'acadus-exp did not answer in time';
    if (this.json === null && this.exitCode === 0) return 'acadus-exp printed no JSON line';
    return withUpgradeHint(
      this.string('reason') ??
        this.string('error') ??
        lastNonBlankLine(this.stderr) ??
        `acadus-exp exited with code ${this.exitCode}`,
    );
  }
}

function lastNonBlankLine(text: string): string | null {
  const lines = kotlinTrim(text).length === 0 ? [] : kotlinLines(kotlinTrim(text));
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] ?? '';
    if (kotlinTrim(line).length > 0) return line;
  }
  return null;
}

export interface ExpRunOptions {
  /** Default 60 s. */
  timeoutMs?: number;
  /** Ends the process when cancelled. */
  token?: CancellationToken;
  /** The project the command is about (`--project` and the working directory). Default: the workspace folder; a worktree for a smoke run. */
  root?: string;
}

export const DEFAULT_COMMAND_TIMEOUT_MS = 60_000;
const VERSION_TIMEOUT_MS = 20_000;

/** The CLI as a service of one workspace: detection, the resolved executable, and `run`. */
export interface AcadusExp {
  /**
   * Every acadus-exp that can be found, in the order they are preferred: the configured one, the one on `PATH`
   * (the login shell's on macOS), uv's tool directory (an IDE started from the Dock may not have it on its `PATH`),
   * and the project's own virtual environment.
   */
  detect(configured?: string): Promise<FoundExecutable[]>;
  /**
   * The executable a run uses: the configured one, which is never replaced by another when it is set and
   * missing (the person chose it), else the first one {@link detect} finds. `undefined` counts as "not installed".
   */
  resolve(): Promise<FoundExecutable | undefined>;
  /** Runs `args` and parses the answer. Never rejects for a process that cannot start or a bad answer: see {@link ExpResult}. */
  run(executable: string, args: readonly string[], options?: ExpRunOptions): Promise<ExpResult>;
  /** `acadus-exp --version` prints `acadus-exp 0.2.0`; the text after the name, or `undefined` when the executable does not run. */
  version(executable: string): Promise<string | undefined>;
}
export const AcadusExpKey = serviceKey<AcadusExp>('acadus.exp.cli');

/** The `argv` of a command: `<executable> -q --project <root> <args>`. */
export function expArgv(
  executable: string,
  projectRoot: string | undefined,
  args: readonly string[],
): string[] {
  const argv = [executable, '-q'];
  if (projectRoot !== undefined) argv.push('--project', projectRoot);
  argv.push(...args);
  return argv;
}

function toResult(result: ProcessResult): ExpResult {
  if (result.startError !== undefined) {
    return new ExpResult(
      -1,
      null,
      '',
      '',
      false,
      `acadus-exp could not start: ${result.startError.message}`,
    );
  }
  return new ExpResult(
    exitCodeOf(result),
    lastJsonLine(result.stdout),
    result.stdout,
    result.stderr,
    result.timedOut,
    null,
    result.cancelled,
  );
}

export class AcadusExpCli implements AcadusExp {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get process() {
    return this.workspace.platform.process;
  }

  async detect(configured = ''): Promise<FoundExecutable[]> {
    const { env } = this.workspace.platform;
    const windows = env.platform === 'win32';
    const found: FoundExecutable[] = [];
    const add = (candidate: string | undefined, source: ExpSource): void => {
      if (candidate === undefined) return;
      const absolute = path.resolve(candidate);
      if (!found.some((f) => path.resolve(f.path) === absolute))
        found.push({ path: candidate, source });
    };
    const name = configured.trim();
    if (name.length > 0) add(await this.resolveConfigured(name), 'configured');
    add(await this.process.findExecutable(ACADUS_EXP_EXECUTABLE), 'PATH');
    // `uv tool install` puts programs in ~/.local/bin on every platform, also on Windows.
    add(
      await this.process.findExecutable(
        path.join(env.homeDir, '.local', 'bin', ACADUS_EXP_EXECUTABLE),
      ),
      'uv tool',
    );
    for (const venv of ['.venv', 'venv']) {
      for (const folder of windows ? ['Scripts', 'bin'] : ['bin']) {
        add(
          await this.process.findExecutable(
            this.workspace.resolve(venv, folder, ACADUS_EXP_EXECUTABLE),
          ),
          'project venv',
        );
      }
    }
    return found;
  }

  /** A configured value as a path to an executable: a path as is, a bare name through `PATH`. `undefined` when it does not run. */
  private async resolveConfigured(name: string): Promise<string | undefined> {
    const windows = this.workspace.platform.env.platform === 'win32';
    if (name.includes('/') || (windows && name.includes('\\'))) {
      return this.process.findExecutable(name, { cwd: this.workspace.root });
    }
    return this.process.findExecutable(name);
  }

  async resolve(): Promise<FoundExecutable | undefined> {
    const { settings } = this.workspace.platform;
    const configured = resolveSettings((key) => settings.get(key)).acadusExpExecutable;
    const all = await this.detect(configured);
    if (configured.length > 0) return all.find((f) => f.source === 'configured');
    return all[0];
  }

  async run(
    executable: string,
    args: readonly string[],
    options: ExpRunOptions = {},
  ): Promise<ExpResult> {
    const root = options.root ?? this.workspace.root;
    const result = await this.process.run({
      argv: expArgv(executable, root, args),
      cwd: root,
      timeoutMs: options.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS,
      token: options.token ?? NEVER_CANCELLED,
    });
    return toResult(result);
  }

  async version(executable: string): Promise<string | undefined> {
    const result = await this.process.run({
      argv: [executable, '--version'],
      timeoutMs: VERSION_TIMEOUT_MS,
    });
    if (result.startError !== undefined || result.exitCode !== 0 || result.timedOut)
      return undefined;
    let text = kotlinTrim(result.stdout);
    if (text.startsWith(ACADUS_EXP_EXECUTABLE)) text = text.slice(ACADUS_EXP_EXECUTABLE.length);
    text = kotlinTrim(text);
    return text.length > 0 ? text : undefined;
  }
}
