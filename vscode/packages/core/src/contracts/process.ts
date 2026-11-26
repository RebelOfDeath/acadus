import type { CancellationToken } from './cancellation';

/** One process to run. Replaces `GeneralCommandLine`. */
export interface ProcessSpec {
  /**
   * The program and its arguments, passed to the process as they are: no shell, no quoting, so spaces
   * and non-ASCII characters in arguments arrive unchanged. The first item is a path or a bare name that
   * is looked up on `PATH`.
   */
  readonly argv: readonly string[];
  /** Working directory. Must exist; a missing one is reported as a start error. */
  readonly cwd?: string;
  /**
   * Variables added to {@link Environment.env} for this process. A value of `undefined` removes the
   * variable. A secret goes here, never into `argv`.
   */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Text or bytes written to the process's standard input first. Default: nothing. */
  readonly stdin?: string | Uint8Array;
  /**
   * Leave standard input open after `stdin` was written, for {@link RunningProcess.write} and
   * `closeStdin` (only useful with `spawn`). Default false: standard input is closed.
   */
  readonly keepStdinOpen?: boolean;
  /** Kill the process (and its children) after this many milliseconds. Default: no limit. */
  readonly timeoutMs?: number;
  /** Kill the process (and its children) when this is cancelled. */
  readonly token?: CancellationToken;
  /** Called for every complete line of standard output, without its line ending (`\n` or `\r\n`). */
  readonly onStdoutLine?: (line: string) => void;
  /** Called for every complete line of standard error. */
  readonly onStderrLine?: (line: string) => void;
  /**
   * Most bytes of each stream kept in the result. Output past it is dropped from the result (the line
   * callbacks still see it) and `stdoutTruncated`/`stderrTruncated` is set. Default 8 MiB.
   */
  readonly maxCaptureBytes?: number;
  /** After the first termination request, wait this long before killing hard. Default 2000. */
  readonly killGraceMs?: number;
}

/** Why a process could not be started. A missing program is a result, not an exception. */
export interface ProcessStartError {
  /** Node error code: `ENOENT` (missing program or working directory), `EACCES`, `ENOTDIR`, ... */
  readonly code: string;
  readonly message: string;
}

/** How a process ended. Replaces `ProcessOutput`. */
export interface ProcessResult {
  /** `null` when the process was killed by a signal or never started. */
  readonly exitCode: number | null;
  /** The signal that ended the process, or `null`. */
  readonly signal: string | null;
  /** Standard output decoded as UTF-8 (invalid bytes become U+FFFD). */
  readonly stdout: string;
  readonly stderr: string;
  readonly stdoutTruncated: boolean;
  readonly stderrTruncated: boolean;
  /** The timeout killed it, so `exitCode` says nothing about the program. */
  readonly timedOut: boolean;
  /** The token killed it. */
  readonly cancelled: boolean;
  readonly durationMs: number;
  /** Set when the process never ran. All other fields then hold their empty values. */
  readonly startError?: ProcessStartError;
}

/** True when the process ran, exited with code 0 and was neither timed out nor cancelled. */
export function processSucceeded(result: ProcessResult): boolean {
  return (
    result.startError === undefined &&
    result.exitCode === 0 &&
    !result.timedOut &&
    !result.cancelled
  );
}

/** A process that is running. */
export interface RunningProcess {
  /** `undefined` when the process never started. */
  readonly pid: number | undefined;
  /** Resolves when the process has ended and its output is complete. Never rejects. */
  readonly result: Promise<ProcessResult>;
  /** Write to standard input. Ignored after the process ended. */
  write(data: string | Uint8Array): void;
  closeStdin(): void;
  /**
   * Ask the process and all its children to end (SIGTERM, or the Windows equivalent), then kill them
   * hard after `killGraceMs`. Safe to call more than once and after the process ended.
   */
  kill(): void;
}

export interface FindExecutableOptions {
  /** Directories searched after `PATH`, for example `~/.local/bin` where `uv tool install` puts programs. */
  readonly extraDirs?: readonly string[];
  /** Base for a relative `name` that contains a separator. */
  readonly cwd?: string;
}

/**
 * Runs external programs. Replaces `GeneralCommandLine`, `CapturingProcessHandler`,
 * `KillableProcessHandler` and `PathEnvironmentVariableUtil`.
 *
 * Rules every implementation keeps:
 * - `run` and `spawn` never reject for a program that cannot start, exits non-zero, times out or is
 *   cancelled: those are fields of {@link ProcessResult}.
 * - Timeout and cancellation end the whole process tree, not only the first process.
 * - Output is bounded by `maxCaptureBytes`, so a runaway program cannot exhaust memory.
 */
export interface ProcessRunner {
  /** Start the process and wait for it to end. */
  run(spec: ProcessSpec): Promise<ProcessResult>;
  /** Start the process and return at once, for programs that live on (a local web server). */
  spawn(spec: ProcessSpec): RunningProcess;
  /**
   * The absolute path of the program `name` would run, or `undefined`. A name with a separator is
   * checked as a path. A bare name is searched on `PATH` (and `PATHEXT` on Windows), then in
   * `extraDirs`. The file must be executable.
   */
  findExecutable(name: string, options?: FindExecutableOptions): Promise<string | undefined>;
}
