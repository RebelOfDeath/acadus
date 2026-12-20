import { spawn } from 'node:child_process';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface RunFakeCliOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  /** Text written to the script's stdin, then stdin is closed. */
  stdin?: string;
  /** Kill the process after this many milliseconds. Default 20000. */
  timeoutMs?: number;
}

export interface RunFakeCliResult {
  /** Exit code, or null when the process was killed by a signal. */
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  /** True when the timeout killed the process. */
  timedOut: boolean;
  /** Set when the process could not be started, for example ENOENT for a missing executable. */
  spawnError?: NodeJS.ErrnoException;
}

/**
 * Run a script as a child process and collect its output. Never rejects: a non-zero exit, a kill, and
 * a missing executable all come back in the result, so tests can assert on failures.
 *
 * Arguments go straight to the process, with no shell, so spaces and unicode in them reach the script
 * unchanged.
 */
export function runFakeCli(
  executable: string,
  args: readonly string[] = [],
  options: RunFakeCliOptions = {},
): Promise<RunFakeCliResult> {
  return new Promise((resolve) => {
    const result: RunFakeCliResult = {
      code: null,
      signal: null,
      stdout: '',
      stderr: '',
      timedOut: false,
    };
    // Node refuses to start a .cmd file without a shell on Windows. The shim that writeFakeCli
    // creates there is the one case that needs it. This path is not covered by the Linux and macOS runs.
    const needsShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(executable);
    const child = needsShell
      ? spawn(
          `"${executable}"`,
          args.map((arg) => `"${arg.replaceAll('"', '\\"')}"`),
          {
            cwd: options.cwd,
            env: { ...process.env, ...options.env },
            stdio: ['pipe', 'pipe', 'pipe'],
            shell: true,
            windowsHide: true,
          },
        )
      : spawn(executable, args, {
          cwd: options.cwd,
          env: { ...process.env, ...options.env },
          stdio: ['pipe', 'pipe', 'pipe'],
          shell: false,
          windowsHide: true,
        });
    const timer = setTimeout(() => {
      result.timedOut = true;
      child.kill('SIGKILL');
    }, options.timeoutMs ?? 20_000);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (result.stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (result.stderr += chunk));
    child.on('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      result.spawnError = error;
      resolve(result);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      result.code = code;
      result.signal = signal;
      resolve(result);
    });
    // The child may exit before it reads stdin; EPIPE is not a test failure.
    child.stdin.on('error', () => undefined);
    child.stdin.end(options.stdin ?? '');
  });
}

export interface FakeCliSpec {
  /** Written to stdout on every call. */
  stdout?: string;
  /** Written to stderr on every call. */
  stderr?: string;
  /** Exit code. Default 0. */
  exitCode?: number;
  /** Wait this long before producing output, for timeout and cancellation tests. */
  delayMs?: number;
  /**
   * JavaScript run first, in a scope with `args` (string array), `stdin` (string) and `process`. It may
   * call `process.exit(n)` after writing output, to script behaviour per argument.
   */
  body?: string;
}

export interface Invocation {
  args: string[];
  cwd: string;
  stdin: string;
}

export interface FakeCli {
  /** Absolute path to execute. On Windows this is a `.cmd` shim. */
  readonly path: string;
  /** Every call so far, in order. */
  invocations(): Promise<Invocation[]>;
}

/**
 * Write a scripted stand-in for an external tool (`claude`, `acadus-exp`, `latexmk`) into `dir`. The
 * script is Node, so it behaves the same on every platform, and each call is recorded.
 */
export async function writeFakeCli(
  dir: string,
  name: string,
  spec: FakeCliSpec = {},
): Promise<FakeCli> {
  await mkdir(dir, { recursive: true });
  const logPath = path.join(dir, `${name}.invocations.jsonl`);
  const scriptPath = path.join(dir, process.platform === 'win32' ? `${name}.cjs` : name);
  const source = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
let stdin = '';
try { stdin = fs.readFileSync(0, 'utf8'); } catch { /* no stdin */ }
fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ args, cwd: process.cwd(), stdin }) + '\\n');
const spec = ${JSON.stringify({ stdout: spec.stdout, stderr: spec.stderr, exitCode: spec.exitCode, delayMs: spec.delayMs })};
function finish() {
  if (spec.stdout) process.stdout.write(spec.stdout);
  if (spec.stderr) process.stderr.write(spec.stderr);
  process.exitCode = spec.exitCode ?? 0;
}
${spec.body ?? ''}
if (spec.delayMs) setTimeout(finish, spec.delayMs); else finish();
`;
  await writeFile(scriptPath, source, 'utf8');
  let executable = scriptPath;
  if (process.platform === 'win32') {
    executable = path.join(dir, `${name}.cmd`);
    await writeFile(
      executable,
      `@echo off\r\n"${process.execPath}" "${scriptPath}" %*\r\n`,
      'utf8',
    );
  } else {
    await chmod(scriptPath, 0o755);
  }
  return {
    path: executable,
    async invocations() {
      let text: string;
      try {
        text = await readFile(logPath, 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw error;
      }
      return text
        .split('\n')
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as Invocation);
    },
  };
}
