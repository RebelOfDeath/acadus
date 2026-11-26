import { type ChildProcess, spawn } from 'node:child_process';
import { open } from 'node:fs/promises';
import path from 'node:path';
import type { CancellationToken } from '../contracts/cancellation';
import type { Environment } from '../contracts/environment';
import { exitCodeOf } from './exitCode';

/** What to start for the built-in runner: a command whose output goes straight into two files. */
export interface FileRedirectSpec {
  /** The program and its arguments, as they are run (no shell). The program is a path or a bare name looked up on `PATH`. */
  readonly argv: readonly string[];
  /** Working directory. */
  readonly cwd: string;
  /** Variables added to the base environment; `undefined` removes one. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Standard output is written here, byte for byte (the file is created or emptied). */
  readonly stdoutFile: string;
  readonly stderrFile: string;
  /** Kill the process tree after this many milliseconds. */
  readonly timeoutMs?: number;
  readonly token?: CancellationToken;
  /** After the first termination request, wait this long before killing hard. Default 2000. */
  readonly killGraceMs?: number;
}

export interface FileRedirectResult {
  /** `null` when a signal ended the process or it never started. */
  readonly exitCode: number | null;
  readonly signal: string | null;
  /** The code recorded for the run: the exit code, or 128 plus the signal number. */
  readonly recordedExitCode: number;
  readonly timedOut: boolean;
  readonly cancelled: boolean;
  /** The command could not start: a missing program, a missing working directory, a file that is not executable. */
  readonly startError?: { readonly code: string; readonly message: string };
}

/**
 * Starts the built-in runner's command with its output redirected to files. The `ProcessRunner` seam captures output as
 * text (bounded, with invalid bytes replaced), which cannot give the exact bytes that a run record hashes, so the runner
 * has its own launcher. The default writes through file descriptors, as Java's `ProcessBuilder.redirectOutput` does. It is a
 * seam so that a test or another host can replace it. Needs a contract change to fold into `ProcessSpec`; see PORT_NOTES.
 */
export interface ProcessLauncher {
  run(spec: FileRedirectSpec): Promise<FileRedirectResult>;
}

const DEFAULT_KILL_GRACE_MS = 2000;

function mergeEnv(
  base: Readonly<Record<string, string | undefined>>,
  overlay: Readonly<Record<string, string | undefined>>,
  caseInsensitive: boolean,
): Record<string, string> {
  const out: Record<string, string> = {};
  const keys = new Map<string, string>();
  const put = (key: string, value: string | undefined): void => {
    const id = caseInsensitive ? key.toUpperCase() : key;
    const existing = keys.get(id);
    if (existing !== undefined) delete out[existing];
    if (value === undefined) {
      keys.delete(id);
      return;
    }
    keys.set(id, key);
    out[key] = value;
  };
  for (const [key, value] of Object.entries(base)) put(key, value);
  for (const [key, value] of Object.entries(overlay)) put(key, value);
  return out;
}

/** {@link ProcessLauncher} over `node:child_process`: POSIX process groups, `taskkill /T /F` on Windows. */
export class NodeProcessLauncher implements ProcessLauncher {
  constructor(
    private readonly environment: Environment,
    /** Resolves a bare program name through the base environment's `PATH` (the process runner's `findExecutable`). */
    private readonly find: (name: string) => Promise<string | undefined>,
  ) {}

  async run(spec: FileRedirectSpec): Promise<FileRedirectResult> {
    const started = (error: { code: string; message: string }): FileRedirectResult => ({
      exitCode: null,
      signal: null,
      recordedExitCode: -1,
      timedOut: false,
      cancelled: false,
      startError: error,
    });
    const platform = this.environment.platform;
    let program = spec.argv[0];
    if (program === undefined || program === '') {
      return started({ code: 'EINVAL', message: 'The command line is empty.' });
    }
    if (!program.includes('/') && !(platform === 'win32' && program.includes('\\'))) {
      const found = await this.find(program);
      if (found === undefined) {
        return started({ code: 'ENOENT', message: `Program not found on PATH: ${program}` });
      }
      program = found;
    }
    const out = await open(spec.stdoutFile, 'w');
    let err;
    try {
      err = await open(spec.stderrFile, 'w');
    } catch (error) {
      await out.close();
      throw error;
    }
    try {
      return await this.start(program, spec, out.fd, err.fd);
    } finally {
      await out.close();
      await err.close();
    }
  }

  private start(
    program: string,
    spec: FileRedirectSpec,
    outFd: number,
    errFd: number,
  ): Promise<FileRedirectResult> {
    const platform = this.environment.platform;
    const env = mergeEnv(this.environment.env, spec.env, platform === 'win32');
    return new Promise<FileRedirectResult>((resolve) => {
      let termination: 'none' | 'timeout' | 'cancel' = 'none';
      let settled = false;
      let child: ChildProcess;
      let timeoutTimer: NodeJS.Timeout | undefined;
      let hardKillTimer: NodeJS.Timeout | undefined;
      const subscription: { token?: { dispose(): void } } = {};
      const signalTree = (signal: 'SIGTERM' | 'SIGKILL'): void => {
        const pid = child.pid;
        if (pid === undefined) return;
        try {
          if (platform === 'win32') {
            const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
              stdio: 'ignore',
              windowsHide: true,
            });
            killer.on('error', () => undefined);
            killer.unref();
          } else {
            process.kill(-pid, signal);
          }
        } catch {
          // ESRCH: the group is already gone.
        }
      };
      const terminate = (reason: 'timeout' | 'cancel'): void => {
        if (termination === 'none') termination = reason;
        if (child.pid === undefined || hardKillTimer !== undefined || settled) return;
        signalTree('SIGTERM');
        hardKillTimer = setTimeout(
          () => signalTree('SIGKILL'),
          spec.killGraceMs ?? DEFAULT_KILL_GRACE_MS,
        );
        hardKillTimer.unref();
      };
      const finish = (result: FileRedirectResult): void => {
        if (settled) return;
        settled = true;
        if (timeoutTimer) clearTimeout(timeoutTimer);
        if (hardKillTimer) clearTimeout(hardKillTimer);
        subscription.token?.dispose();
        // Descendants that outlived a terminated process are not ours to leave behind.
        if (termination !== 'none') signalTree('SIGKILL');
        resolve(result);
      };
      try {
        child = spawn(program, spec.argv.slice(1), {
          cwd: spec.cwd,
          env,
          shell: false,
          windowsHide: true,
          detached: platform !== 'win32',
          stdio: ['ignore', outFd, errFd],
        });
      } catch (error) {
        const e = error as NodeJS.ErrnoException;
        finish({
          exitCode: null,
          signal: null,
          recordedExitCode: -1,
          timedOut: false,
          cancelled: false,
          startError: { code: e.code ?? 'EUNKNOWN', message: e.message },
        });
        return;
      }
      child.on('error', (error: NodeJS.ErrnoException) => {
        if (child.pid === undefined) {
          finish({
            exitCode: null,
            signal: null,
            recordedExitCode: -1,
            timedOut: false,
            cancelled: false,
            startError: { code: error.code ?? 'EUNKNOWN', message: error.message },
          });
        }
      });
      child.on('close', (code, signal) => {
        finish({
          exitCode: code,
          signal,
          recordedExitCode: exitCodeOf({ exitCode: code, signal }),
          timedOut: termination === 'timeout',
          cancelled: termination === 'cancel',
        });
      });
      if (spec.timeoutMs !== undefined) {
        timeoutTimer = setTimeout(() => terminate('timeout'), spec.timeoutMs);
      }
      if (spec.token !== undefined) {
        subscription.token = spec.token.onCancellationRequested(() => terminate('cancel'));
        if (spec.token.isCancellationRequested) terminate('cancel');
      }
    });
  }
}

/** The directory that holds both log files of a run. */
export function logPaths(runsDir: string, runId: string): { out: string; err: string } {
  return { out: path.join(runsDir, `${runId}.out`), err: path.join(runsDir, `${runId}.err`) };
}
