import { type ChildProcess, spawn as nodeSpawn } from 'node:child_process';
import { access, constants, stat } from 'node:fs/promises';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import {
  type Environment,
  type FindExecutableOptions,
  type Logger,
  NULL_LOGGER,
  type ProcessResult,
  type ProcessRunner,
  type ProcessSpec,
  type RunningProcess,
} from '../contracts';

const DEFAULT_MAX_CAPTURE_BYTES = 8 * 1024 * 1024;
const DEFAULT_KILL_GRACE_MS = 2000;
/** How long to wait for the output pipes to close after the process exited, before giving up on them. */
const PIPE_DRAIN_MS = 500;

/** Splits a byte stream into lines at `\n`, dropping a `\r` before it, across chunk boundaries and multi-byte characters. */
class LineSplitter {
  private readonly decoder = new StringDecoder('utf8');
  private pending = '';

  constructor(private readonly onLine: (line: string) => void) {}

  push(chunk: Buffer): void {
    this.pending += this.decoder.write(chunk);
    let index = this.pending.indexOf('\n');
    while (index >= 0) {
      this.emit(this.pending.slice(0, index));
      this.pending = this.pending.slice(index + 1);
      index = this.pending.indexOf('\n');
    }
  }

  end(): void {
    this.pending += this.decoder.end();
    if (this.pending.length > 0) this.emit(this.pending);
    this.pending = '';
  }

  private emit(line: string): void {
    this.onLine(line.endsWith('\r') ? line.slice(0, -1) : line);
  }
}

/** Collects up to `limit` bytes of a stream. */
class BoundedCapture {
  private readonly chunks: Buffer[] = [];
  private size = 0;
  truncated = false;

  constructor(private readonly limit: number) {}

  push(chunk: Buffer): void {
    if (this.truncated) return;
    const room = this.limit - this.size;
    if (chunk.length <= room) {
      this.chunks.push(chunk);
      this.size += chunk.length;
      return;
    }
    if (room > 0) this.chunks.push(chunk.subarray(0, room));
    this.size = this.limit;
    this.truncated = true;
  }

  text(): string {
    return Buffer.concat(this.chunks).toString('utf8');
  }
}

function mergeEnv(
  base: Readonly<Record<string, string | undefined>>,
  overlay: Readonly<Record<string, string | undefined>> | undefined,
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
  for (const [key, value] of Object.entries(overlay ?? {})) put(key, value);
  return out;
}

/** Quote one argument for `cmd.exe` (`"` doubled by backslash, whole argument in quotes). */
function quoteForCmd(arg: string): string {
  return `"${arg.replaceAll('"', '\\"')}"`;
}

function isWindowsBatch(file: string): boolean {
  return process.platform === 'win32' && /\.(cmd|bat)$/i.test(file);
}

async function isExecutableFile(file: string, platform: NodeJS.Platform): Promise<boolean> {
  try {
    const stats = await stat(file);
    if (!stats.isFile()) return false;
    if (platform === 'win32') return true;
    await access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function startFailure(code: string, message: string, durationMs = 0): ProcessResult {
  return {
    exitCode: null,
    signal: null,
    stdout: '',
    stderr: '',
    stdoutTruncated: false,
    stderrTruncated: false,
    timedOut: false,
    cancelled: false,
    durationMs,
    startError: { code, message },
  };
}

/**
 * {@link ProcessRunner} over `node:child_process`.
 *
 * - No shell (except for Windows `.cmd` and `.bat` files, which cannot run without one), so arguments
 *   arrive unchanged.
 * - On POSIX the child leads its own process group, and timeout and cancellation signal the whole group
 *   (SIGTERM, then SIGKILL after `killGraceMs`). On Windows they run `taskkill /T /F` (not covered by the
 *   Linux and macOS test runs).
 * - A program that cannot start is a result with `startError`, never an exception.
 */
export class NodeProcessRunner implements ProcessRunner {
  constructor(
    private readonly environment: Environment,
    private readonly log: Logger = NULL_LOGGER,
  ) {}

  run(spec: ProcessSpec): Promise<ProcessResult> {
    return this.spawn(spec).result;
  }

  spawn(spec: ProcessSpec): RunningProcess {
    return new ProcessRun(spec, this.environment, this.log, (name) => this.findExecutable(name));
  }

  async findExecutable(
    name: string,
    options: FindExecutableOptions = {},
  ): Promise<string | undefined> {
    const platform = this.environment.platform;
    const pathApi = platform === 'win32' ? path.win32 : path.posix;
    const extensions =
      platform === 'win32'
        ? (this.environment.getEnv('PATHEXT') ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
        : [];
    const candidatesFor = (base: string): string[] => {
      if (platform !== 'win32') return [base];
      const hasExtension = extensions.some((ext) => base.toUpperCase().endsWith(ext.toUpperCase()));
      return hasExtension ? [base] : [base, ...extensions.map((ext) => base + ext)];
    };

    if (name.includes('/') || (platform === 'win32' && name.includes('\\'))) {
      const resolved = pathApi.resolve(options.cwd ?? process.cwd(), name);
      for (const candidate of candidatesFor(resolved)) {
        if (await isExecutableFile(candidate, platform)) return candidate;
      }
      return undefined;
    }
    const dirs = [
      ...(this.environment.getEnv('PATH') ?? '')
        .split(this.environment.pathSeparator)
        .filter(Boolean),
      ...(options.extraDirs ?? []),
    ];
    for (const dir of dirs) {
      for (const candidate of candidatesFor(pathApi.join(dir, name))) {
        if (await isExecutableFile(candidate, platform)) return candidate;
      }
    }
    return undefined;
  }
}

class ProcessRun implements RunningProcess {
  readonly result: Promise<ProcessResult>;
  private child: ChildProcess | undefined;
  private stdinOpen = false;
  private termination: 'none' | 'timeout' | 'cancel' = 'none';
  private hardKillTimer: NodeJS.Timeout | undefined;
  private exited = false;

  constructor(
    private readonly spec: ProcessSpec,
    private readonly environment: Environment,
    private readonly log: Logger,
    private readonly find: (name: string) => Promise<string | undefined>,
  ) {
    this.result = this.execute();
  }

  get pid(): number | undefined {
    return this.child?.pid;
  }

  write(data: string | Uint8Array): void {
    const stdin = this.child?.stdin;
    if (this.stdinOpen && stdin && !stdin.destroyed && stdin.writable) stdin.write(data);
  }

  closeStdin(): void {
    const stdin = this.child?.stdin;
    if (stdin && !stdin.destroyed) stdin.end();
    this.stdinOpen = false;
  }

  kill(): void {
    this.terminate('cancel');
  }

  private terminate(reason: 'timeout' | 'cancel'): void {
    if (this.termination === 'none') this.termination = reason;
    const child = this.child;
    if (!child || child.pid === undefined || this.exited) return;
    if (this.hardKillTimer) return;
    this.signalTree(child.pid, 'SIGTERM');
    const grace = this.spec.killGraceMs ?? DEFAULT_KILL_GRACE_MS;
    this.hardKillTimer = setTimeout(() => {
      if (child.pid !== undefined) this.signalTree(child.pid, 'SIGKILL');
    }, grace);
    this.hardKillTimer.unref();
  }

  /** Signal the process and its descendants. */
  private signalTree(pid: number, signal: 'SIGTERM' | 'SIGKILL'): void {
    try {
      if (this.environment.platform === 'win32') {
        // No graceful variant for a console-less tree: end it at once.
        const killer = nodeSpawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
        });
        killer.on('error', () => undefined);
        killer.unref();
      } else {
        process.kill(-pid, signal);
      }
    } catch (error) {
      // ESRCH: the group is already gone.
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
        this.log.warn(`Could not signal process ${pid}: ${String(error)}`);
      }
    }
  }

  private async execute(): Promise<ProcessResult> {
    const spec = this.spec;
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    const platform = this.environment.platform;

    if (spec.argv.length === 0 || spec.argv[0] === undefined || spec.argv[0] === '') {
      return startFailure('EINVAL', 'The command line is empty.');
    }
    if (spec.token?.isCancellationRequested)
      return { ...startFailure('', ''), startError: undefined, cancelled: true };

    if (spec.cwd !== undefined) {
      const cwdStat = await stat(spec.cwd).catch(() => undefined);
      if (!cwdStat)
        return startFailure('ENOENT', `The working directory does not exist: ${spec.cwd}`);
      if (!cwdStat.isDirectory()) {
        return startFailure('ENOTDIR', `The working directory is not a folder: ${spec.cwd}`);
      }
    }

    let program = spec.argv[0];
    if (!program.includes('/') && !(platform === 'win32' && program.includes('\\'))) {
      const found = await this.find(program);
      if (!found) return startFailure('ENOENT', `Program not found on PATH: ${program}`);
      program = found;
    }
    if (this.termination !== 'none')
      return { ...startFailure('', ''), startError: undefined, cancelled: true };

    const args = spec.argv.slice(1);
    const env = mergeEnv(this.environment.env, spec.env, platform === 'win32');
    const batch = isWindowsBatch(program);
    const maxBytes = spec.maxCaptureBytes ?? DEFAULT_MAX_CAPTURE_BYTES;
    const stdout = new BoundedCapture(maxBytes);
    const stderr = new BoundedCapture(maxBytes);
    const safe = (callback: ((line: string) => void) | undefined) =>
      callback
        ? (line: string) => {
            try {
              callback(line);
            } catch (error) {
              // A failing callback must not break the process handling or leave the result unresolved.
              this.log.warn(`A process line callback failed: ${String(error)}`);
            }
          }
        : undefined;
    const onOut = safe(spec.onStdoutLine);
    const onErr = safe(spec.onStderrLine);
    const outLines = onOut ? new LineSplitter(onOut) : undefined;
    const errLines = onErr ? new LineSplitter(onErr) : undefined;

    return await new Promise<ProcessResult>((resolve) => {
      let settled = false;
      let timeoutTimer: NodeJS.Timeout | undefined;
      let drainTimer: NodeJS.Timeout | undefined;
      const subscription: { token?: { dispose(): void } } = {};

      const finish = (code: number | null, signal: NodeJS.Signals | null): void => {
        if (settled) return;
        settled = true;
        if (timeoutTimer) clearTimeout(timeoutTimer);
        if (drainTimer) clearTimeout(drainTimer);
        subscription.token?.dispose();
        outLines?.end();
        errLines?.end();
        // Descendants that outlived a terminated process are not ours to leave behind.
        if (this.termination !== 'none' && child.pid !== undefined) {
          if (this.hardKillTimer) clearTimeout(this.hardKillTimer);
          this.signalTree(child.pid, 'SIGKILL');
        }
        if (this.hardKillTimer) clearTimeout(this.hardKillTimer);
        resolve({
          exitCode: code,
          signal,
          stdout: stdout.text(),
          stderr: stderr.text(),
          stdoutTruncated: stdout.truncated,
          stderrTruncated: stderr.truncated,
          timedOut: this.termination === 'timeout',
          cancelled: this.termination === 'cancel',
          durationMs: elapsed(),
        });
      };

      const child = batch
        ? nodeSpawn(quoteForCmd(program), args.map(quoteForCmd), {
            cwd: spec.cwd,
            env,
            shell: true,
            windowsHide: true,
            stdio: ['pipe', 'pipe', 'pipe'],
          })
        : nodeSpawn(program, args, {
            cwd: spec.cwd,
            env,
            shell: false,
            windowsHide: true,
            detached: platform !== 'win32',
            stdio: ['pipe', 'pipe', 'pipe'],
          });
      this.child = child;

      child.on('error', (error: NodeJS.ErrnoException) => {
        if (settled) return;
        if (child.pid === undefined) {
          settled = true;
          if (timeoutTimer) clearTimeout(timeoutTimer);
          subscription.token?.dispose();
          resolve(startFailure(error.code ?? 'EUNKNOWN', error.message, elapsed()));
        } else {
          this.log.warn(`Process ${child.pid} reported an error: ${error.message}`);
        }
      });

      child.stdout?.on('data', (chunk: Buffer) => {
        stdout.push(chunk);
        outLines?.push(chunk);
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr.push(chunk);
        errLines?.push(chunk);
      });
      child.stdout?.on('error', () => undefined);
      child.stderr?.on('error', () => undefined);

      child.on('exit', (code, signal) => {
        this.exited = true;
        // The pipes can stay open when a background process inherited them; do not wait for them forever.
        drainTimer = setTimeout(() => finish(code, signal), PIPE_DRAIN_MS);
        drainTimer.unref();
      });
      child.on('close', (code, signal) => finish(code, signal));

      const stdin = child.stdin;
      if (stdin) {
        stdin.on('error', () => undefined);
        if (spec.keepStdinOpen) {
          this.stdinOpen = true;
          if (spec.stdin !== undefined && spec.stdin !== '') stdin.write(spec.stdin);
        } else if (spec.stdin === undefined || spec.stdin === '') {
          stdin.end();
        } else {
          stdin.end(spec.stdin);
        }
      }

      if (spec.timeoutMs !== undefined) {
        timeoutTimer = setTimeout(() => this.terminate('timeout'), spec.timeoutMs);
      }
      subscription.token = spec.token?.onCancellationRequested(() => this.terminate('cancel'));
      if (this.termination !== 'none') this.terminate(this.termination);
    });
  }
}
