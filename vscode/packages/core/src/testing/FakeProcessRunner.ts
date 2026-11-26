import path from 'node:path';
import {
  CancellationTokenSource,
  type FindExecutableOptions,
  type ProcessResult,
  type ProcessRunner,
  type ProcessSpec,
  type RunningProcess,
} from '../contracts';

/** One element of an argv pattern: an exact string, a regular expression, `*` for any one argument. */
export type ArgPattern = string | RegExp;
/** An argv pattern: a list matched element by element (the program matches by full path or base name), a trailing `**` accepts any further arguments, or a predicate. */
export type ArgvPattern = readonly ArgPattern[] | ((spec: ProcessSpec) => boolean);

/** What a fake process does. */
export interface FakeResponse {
  exitCode?: number | null;
  signal?: string | null;
  stdout?: string;
  stderr?: string;
  /** Wait this long (real time) before the process ends. Timeout and cancellation still apply. */
  delayMs?: number;
  /** Never end by itself; only a timeout or a cancellation ends it. */
  hang?: boolean;
  /** Make the process fail to start, like a missing program. */
  startError?: { code: string; message: string };
}

export type Responder =
  FakeResponse | ((spec: ProcessSpec, callNumber: number) => FakeResponse | Promise<FakeResponse>);

interface Rule {
  pattern: ArgvPattern;
  responder: Responder;
  remaining: number;
  used: number;
}

function baseName(program: string): string {
  const name = path.basename(program.replaceAll('\\', '/'));
  return name.replace(/\.(exe|cmd|bat)$/i, '');
}

/** Whether `argv` matches `pattern`. Exported for tests of the matcher. */
export function matchesArgv(pattern: readonly ArgPattern[], argv: readonly string[]): boolean {
  const rest = pattern[pattern.length - 1] === '**';
  const wanted = rest ? pattern.slice(0, -1) : pattern;
  if (rest ? argv.length < wanted.length : argv.length !== wanted.length) return false;
  return wanted.every((element, index) => {
    const actual = argv[index] ?? '';
    if (element === '*') return true;
    const candidates = index === 0 ? [actual, baseName(actual)] : [actual];
    return candidates.some((value) =>
      typeof element === 'string' ? value === element : element.test(value),
    );
  });
}

function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  const lines = text.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/**
 * A {@link ProcessRunner} that matches argv patterns to scripted responses and records every call. No
 * process starts. A call that matches no rule fails to start with `ENOENT` (as a missing program would);
 * call `strict()` to make it throw so a test notices an unexpected command.
 */
export class FakeProcessRunner implements ProcessRunner {
  /** Every spec run or spawned, oldest first. */
  readonly calls: ProcessSpec[] = [];
  /** Text written to the standard input of spawned fakes, by call index. */
  readonly stdinWrites: string[][] = [];
  private readonly rules: Rule[] = [];
  private readonly known = new Map<string, string>();
  private isStrict = false;
  private callCount = 0;

  strict(): this {
    this.isStrict = true;
    return this;
  }

  /** Respond to argv matching `pattern`. `times` limits how often the rule applies. Earlier rules win. */
  when(pattern: ArgvPattern, responder: Responder, options: { times?: number } = {}): this {
    this.rules.push({ pattern, responder, remaining: options.times ?? Infinity, used: 0 });
    return this;
  }

  /** Make `findExecutable(name)` find a program. */
  provide(name: string, foundAt = `/usr/bin/${name}`): this {
    this.known.set(name, foundAt);
    return this;
  }

  /** The calls whose program is `program` (full path or base name). */
  callsTo(program: string): ProcessSpec[] {
    return this.calls.filter((spec) => {
      const first = spec.argv[0] ?? '';
      return first === program || baseName(first) === program;
    });
  }

  findExecutable(name: string, _options?: FindExecutableOptions): Promise<string | undefined> {
    return Promise.resolve(this.known.get(name) ?? this.known.get(baseName(name)));
  }

  run(spec: ProcessSpec): Promise<ProcessResult> {
    return this.spawn(spec).result;
  }

  spawn(spec: ProcessSpec): RunningProcess {
    const index = this.callCount++;
    this.calls.push(spec);
    this.stdinWrites[index] = [];
    const killer = new CancellationTokenSource();
    const result = this.execute(spec, index, killer);
    return {
      pid: 10_000 + index,
      result,
      write: (data) => {
        this.stdinWrites[index]?.push(
          typeof data === 'string' ? data : Buffer.from(data).toString('utf8'),
        );
      },
      closeStdin: () => undefined,
      kill: () => killer.cancel(),
    };
  }

  private empty(overrides: Partial<ProcessResult>): ProcessResult {
    return {
      exitCode: 0,
      signal: null,
      stdout: '',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      timedOut: false,
      cancelled: false,
      durationMs: 0,
      ...overrides,
    };
  }

  private async execute(
    spec: ProcessSpec,
    index: number,
    killer: CancellationTokenSource,
  ): Promise<ProcessResult> {
    const rule = this.rules.find(
      (r) =>
        r.remaining > 0 &&
        (typeof r.pattern === 'function' ? r.pattern(spec) : matchesArgv(r.pattern, spec.argv)),
    );
    if (!rule) {
      if (this.isStrict) {
        throw new Error(`Unexpected process: ${JSON.stringify(spec.argv)}`);
      }
      return this.empty({
        exitCode: null,
        startError: { code: 'ENOENT', message: `Program not found: ${spec.argv[0] ?? ''}` },
      });
    }
    rule.remaining -= 1;
    rule.used += 1;
    const response =
      typeof rule.responder === 'function' ? await rule.responder(spec, rule.used) : rule.responder;
    if (response.startError) return this.empty({ exitCode: null, startError: response.startError });

    if (spec.token?.isCancellationRequested) return this.empty({ exitCode: null, cancelled: true });

    const wait = response.hang ? Infinity : (response.delayMs ?? 0);
    if (wait > 0) {
      const outcome = await new Promise<'done' | 'timeout' | 'cancel'>((resolve) => {
        let timer: NodeJS.Timeout | undefined;
        let limit: NodeJS.Timeout | undefined;
        let subscriptions: ({ dispose(): void } | undefined)[] = [];
        let ended = false;
        const end = (what: 'done' | 'timeout' | 'cancel') => {
          if (ended) return;
          ended = true;
          if (timer) clearTimeout(timer);
          if (limit) clearTimeout(limit);
          for (const s of subscriptions) s?.dispose();
          resolve(what);
        };
        subscriptions = [
          spec.token?.onCancellationRequested(() => end('cancel')),
          killer.token.onCancellationRequested(() => end('cancel')),
        ];
        if (Number.isFinite(wait)) timer = setTimeout(() => end('done'), wait);
        if (spec.timeoutMs !== undefined) limit = setTimeout(() => end('timeout'), spec.timeoutMs);
      });
      if (outcome === 'timeout')
        return this.empty({ exitCode: null, signal: 'SIGKILL', timedOut: true });
      if (outcome === 'cancel')
        return this.empty({ exitCode: null, signal: 'SIGKILL', cancelled: true });
    }

    const stdout = response.stdout ?? '';
    const stderr = response.stderr ?? '';
    for (const line of splitLines(stdout)) spec.onStdoutLine?.(line);
    for (const line of splitLines(stderr)) spec.onStderrLine?.(line);
    void index;
    return this.empty({
      exitCode: response.exitCode === undefined ? 0 : response.exitCode,
      signal: response.signal ?? null,
      stdout,
      stderr,
    });
  }
}
