// Runs TeX for the previews (TikZ pictures and slides): one time limit and one cancellation over all programs of a
// compile, a dumped preamble that saves loading it again, and the errors with their file and line.
import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  type AcadusWorkspace,
  type CancellationToken,
  CancellationTokenSource,
  type ProcessResult,
  processSucceeded,
} from '../contracts';

export type TexProgram = 'latex' | 'pdflatex' | 'lualatex' | 'xelatex';

export interface TexProblem {
  message: string;
  /** Line in the document (from 1), when TeX named one that is in it. */
  line?: number;
}

export interface TexFailure {
  ok: false;
  /** `no-tex`: a needed program is not installed. `cancelled`: a newer compile replaced this one. */
  kind: 'no-tex' | 'cancelled' | 'failed';
  problems: TexProblem[];
  log?: string;
}

export class TexCancelled extends Error {}

export class TexFailed extends Error {
  constructor(readonly failure: TexFailure) {
    super(failure.problems[0]?.message ?? failure.kind);
  }
}

/** The failure a caller answers with for anything thrown during a compile. */
export function texFailure(error: unknown): TexFailure {
  if (error instanceof TexCancelled) return { ok: false, kind: 'cancelled', problems: [] };
  if (error instanceof TexFailed) return error.failure;
  return {
    ok: false,
    kind: 'failed',
    problems: [{ message: error instanceof Error ? error.message : String(error) }],
  };
}

/** The programs of one compile: shared time limit, cancellation and search paths. */
export class TexRun {
  /** Folder of dumped formats, once one is in use. */
  formats: string | undefined;

  constructor(
    private readonly workspace: AcadusWorkspace,
    /** The folder TeX runs in. */
    readonly rootDir: string,
    /** The temporary folder it writes to. */
    readonly dir: string,
    readonly token: CancellationToken,
    private readonly deadline: number,
  ) {}

  async process(
    argv: string[],
    cwd: string = this.rootDir,
    env: Readonly<Record<string, string>> = {},
  ): Promise<ProcessResult> {
    if (this.token.isCancellationRequested) throw new TexCancelled();
    const { process: runner, resources, env: environment } = this.workspace.platform;
    const remaining = this.deadline - Date.now();
    const timeout = new TexFailed({
      ok: false,
      kind: 'failed',
      problems: [{ message: 'TeX took too long and was stopped.' }],
    });
    if (remaining <= 0) throw timeout;
    const sep = environment.pathSeparator;
    const result = await runner.run({
      argv,
      cwd,
      env: {
        // TeX wraps its output at 79 characters, which would split file names and messages.
        max_print_line: '2000',
        error_line: '254',
        half_error_line: '238',
        // The trailing separator keeps TeX's own search path. The last entry holds `acadus.sty`.
        TEXINPUTS: [this.dir, '.', resources.path('latex'), ''].join(sep),
        ...(this.formats === undefined ? {} : { TEXFORMATS: `${this.formats}${sep}` }),
        ...env,
      },
      timeoutMs: remaining,
      token: this.token,
    });
    if (result.cancelled) throw new TexCancelled();
    if (result.timedOut) throw timeout;
    // Not permitted to start, as in an untrusted workspace: say that, not that the program is missing.
    if (result.startError?.code === 'EPERM') {
      throw new TexFailed({
        ok: false,
        kind: 'failed',
        problems: [{ message: result.startError.message }],
      });
    }
    return result;
  }
}

/** The engine other than pdfTeX that the document or a setting asks for. `code` is without comments. */
export function unicodeProgram(
  workspace: AcadusWorkspace,
  written: string,
  code: string,
): 'lualatex' | 'xelatex' | undefined {
  const magic = /%\s*!TEX\s+(?:TS-)?program\s*=\s*(lualatex|xelatex)/i.exec(written);
  if (magic) return (magic[1] as string).toLowerCase() as 'lualatex' | 'xelatex';
  const engine = workspace.platform.settings.get('acadus.latex.engine');
  if (engine === 'lualatex' || engine === 'xelatex') return engine;
  if (
    /\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\b(fontspec|unicode-math|polyglossia|luacode|luatexbase)\b|\\directlua|\\usetikzlibrary\s*\{[^}]*graphdrawing/.test(
      code,
    )
  )
    return 'lualatex';
  return undefined;
}

export function noTexProgram(program: string, seeing: string): TexFailed {
  return new TexFailed({
    ok: false,
    kind: 'no-tex',
    problems: [
      { message: `${program} was not found. Install a TeX distribution to see ${seeing}.` },
    ],
  });
}

const KEPT_FORMATS = 8;

export interface TexFormat {
  /** What `-fmt=` is given. */
  name: string;
  /** Written when the document compiles only without the format, so that it is not dumped again. */
  failed: string;
}

export interface TexFormatRequest {
  program: 'latex' | 'pdflatex';
  /** Everything up to `\begin{document}`. */
  preamble: string;
  /** What else the format depends on: the text of the files the preamble reads. */
  parts: readonly string[];
  /** The file `preamble` and `\dump` are written to; TeX names it in its errors. */
  dumpFile: string;
  /** Files that may change without making the format outdated. */
  ignored?: ReadonlySet<string>;
}

export interface TexFormatOptions {
  /**
   * Dump on its own, so that compiles that need the same format wait for one dump, and a compile that is
   * cancelled leaves it running for the next one.
   */
  shared?: boolean;
  timeLimitMs?: number;
}

/** Preambles dumped as TeX formats, kept in a folder of the cache by the hash of everything the preamble reads. */
export class TexFormats {
  private readonly versions = new Map<string, Promise<string>>();
  private readonly dumping = new Map<string, Promise<boolean>>();
  private readonly disposal = new CancellationTokenSource();

  constructor(
    private readonly workspace: AcadusWorkspace,
    /** Folder in the cache folder, such as `tikz`. */
    private readonly area: string,
    private readonly options: TexFormatOptions = {},
  ) {}

  private get fs() {
    return this.workspace.platform.fs;
  }

  dispose(): void {
    this.disposal.cancel();
  }

  /** Asked once per program, outside any one compile, so that a cancelled preview cannot fail it for another. */
  private version(program: TexProgram): Promise<string> {
    let version = this.versions.get(program);
    if (!version) {
      version = this.workspace.platform.process
        .run({ argv: [program, '--version'], timeoutMs: 10_000 })
        .then((r) => {
          if (r.startError) this.versions.delete(program);
          return r.stdout.split('\n')[0] ?? '';
        });
      this.versions.set(program, version);
    }
    return version;
  }

  /** The format of a preamble, dumped when needed. `undefined` when this preamble cannot be dumped. */
  async formatFor(run: TexRun, request: TexFormatRequest): Promise<TexFormat | undefined> {
    const { program, preamble } = request;
    const folder = path.join(this.workspace.platform.env.cacheDir, this.area, 'formats');
    const hash = createHash('sha256');
    for (const part of [program, await this.version(program), preamble, ...request.parts]) {
      hash.update(part).update('\0');
    }
    const name = `acadus-${hash.digest('hex').slice(0, 24)}`;
    const file = path.join(folder, `${name}.fmt`);
    const failed = path.join(folder, `${name}.failed`);
    if (await this.fs.stat(failed)) return undefined;
    run.formats = folder;
    const inputs = path.join(folder, `${name}.inputs.json`);
    if ((await this.fs.stat(file)) && (await this.unchanged(inputs))) return { name, failed };
    const target = { folder, name, file, failed, inputs };
    const made = this.options.shared
      ? await this.sharedDump(run, request, target)
      : await this.dump(run, request, target);
    return made ? { name, failed } : undefined;
  }

  private async sharedDump(
    run: TexRun,
    request: TexFormatRequest,
    target: DumpTarget,
  ): Promise<boolean> {
    let dumping = this.dumping.get(target.name);
    if (!dumping) {
      dumping = (async () => {
        const dir = await this.fs.makeTempDir('acadus-format-');
        const deadline = Date.now() + (this.options.timeLimitMs ?? 60_000);
        const own = new TexRun(this.workspace, run.rootDir, dir, this.disposal.token, deadline);
        own.formats = target.folder;
        try {
          return await this.dump(own, request, target);
        } finally {
          await this.fs.remove(dir, { recursive: true, force: true }).catch(() => undefined);
        }
      })().finally(() => this.dumping.delete(target.name));
      // A compile that stopped waiting leaves nobody to see a failure.
      dumping.catch(() => undefined);
      this.dumping.set(target.name, dumping);
    }
    const waiting = dumping;
    return await new Promise((resolve, reject) => {
      const stop = run.token.onCancellationRequested(() => reject(new TexCancelled()));
      if (run.token.isCancellationRequested) reject(new TexCancelled());
      waiting.then(resolve, reject).finally(() => stop.dispose());
    });
  }

  private async dump(
    run: TexRun,
    request: TexFormatRequest,
    { folder, name, file, failed, inputs }: DumpTarget,
  ): Promise<boolean> {
    const { program, preamble, dumpFile } = request;
    await this.fs.writeFile(path.join(run.dir, dumpFile), `${preamble}\\dump\n`);
    const result = await run.process([
      program,
      '-ini',
      `-jobname=${name}`,
      `-output-directory=${run.dir}`,
      '-interaction=nonstopmode',
      '-halt-on-error',
      '-no-shell-escape',
      '-recorder',
      `&${program}`,
      dumpFile,
    ]);
    if (result.startError) return false;
    const dumped = path.join(run.dir, `${name}.fmt`);
    if (!processSucceeded(result) || !(await this.fs.stat(dumped))) {
      await this.fs.writeFile(failed, '');
      return false;
    }
    await this.fs.mkdir(folder);
    // Another window may read the folder meanwhile: the format appears complete or not at all.
    const partial = path.join(folder, `${name}.${path.basename(run.dir)}.tmp`);
    await this.fs.copy(dumped, partial);
    await this.fs.rename(partial, file);
    const read = await this.inputsOf(run, path.join(run.dir, `${name}.fls`), request.ignored);
    await this.fs.writeFileAtomic(inputs, Buffer.from(JSON.stringify(read)));
    await this.prune(folder);
    return true;
  }

  /**
   * The files a dump read, each with its time and size. They include what the preamble loads that is not part of
   * the hash, such as a class or a TikZ library of the project.
   */
  private async inputsOf(
    run: TexRun,
    recorded: string,
    ignored: ReadonlySet<string> | undefined,
  ): Promise<[string, string][]> {
    const files = new Set<string>();
    for (const line of (await this.fs.readText(recorded).catch(() => '')).split(/\r?\n/)) {
      if (!line.startsWith('INPUT ')) continue;
      const file = path.resolve(run.rootDir, line.slice('INPUT '.length));
      if (ignored?.has(file)) continue;
      // The files of this compile are gone after it.
      if (
        path.relative(run.dir, file).startsWith('..') ||
        path.isAbsolute(path.relative(run.dir, file))
      )
        files.add(file);
    }
    const stamped = await Promise.all(
      [...files].map(async (file): Promise<[string, string]> => [file, await this.stamp(file)]),
    );
    return stamped.filter(([, stamp]) => stamp !== '');
  }

  private async stamp(file: string): Promise<string> {
    const stat = await this.fs.stat(file).catch(() => undefined);
    return stat ? `${stat.mtimeMs}:${stat.size}` : '';
  }

  private async unchanged(inputs: string): Promise<boolean> {
    try {
      const recorded = JSON.parse(await this.fs.readText(inputs)) as [string, string][];
      const same = await Promise.all(
        recorded.map(async ([file, stamp]) => (await this.stamp(file)) === stamp),
      );
      return same.every(Boolean);
    } catch {
      return false;
    }
  }

  private async prune(folder: string): Promise<void> {
    const formats: { file: string; mtime: number }[] = [];
    for (const entry of await this.fs.readDir(folder).catch(() => [])) {
      if (!entry.name.endsWith('.fmt')) continue;
      const file = path.join(folder, entry.name);
      formats.push({ file, mtime: (await this.fs.stat(file))?.mtimeMs ?? 0 });
    }
    formats.sort((a, b) => b.mtime - a.mtime);
    for (const old of formats.slice(KEPT_FORMATS)) {
      await this.fs.remove(old.file, { force: true });
      await this.fs.remove(old.file.replace(/\.fmt$/, '.inputs.json'), { force: true });
    }
  }
}

interface DumpTarget {
  folder: string;
  name: string;
  file: string;
  failed: string;
  inputs: string;
}

/**
 * The first errors of a TeX run made with `-file-line-error`. `place` turns a file name and a line of what TeX
 * read into the problem a person sees. `after` holds the lines TeX wrote below the error.
 */
export function texErrors(
  output: string,
  place: (file: string, line: number, message: string, after: string[]) => TexProblem,
): TexProblem[] {
  const lines = output.split(/\r?\n/);
  const problems: TexProblem[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < lines.length && problems.length < 5; i++) {
    const located =
      /^(.*?\.(?:tex|sty|cls|def|cfg|code\.tex|tikz|aux|nav|toc|snm|out|bbl|vrb)):(\d+): (.*)$/.exec(
        lines[i] as string,
      );
    const bare = located ? undefined : /^! (.*)$/.exec(lines[i] as string);
    if (!located && !bare) continue;
    let message = ((located?.[3] ?? bare?.[1]) as string).trim();
    if (/^ ?==> Fatal error|^Emergency stop/.test(message) && problems.length > 0) continue;
    if (message === 'Undefined control sequence.') {
      const at = lines.slice(i + 1, i + 12).find((l) => /^l\.\d+ /.test(l));
      const command = at ? /(\\[A-Za-z@]+)\s*$/.exec(at)?.[1] : undefined;
      if (command) message = `Undefined control sequence ${command}.`;
    }
    const problem = located
      ? place(
          path.basename((located[1] as string).replaceAll('\\', '/')),
          Number(located[2]),
          message,
          lines.slice(i + 1, i + 12),
        )
      : { message };
    const key = `${problem.line ?? ''} ${problem.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      problems.push(problem);
    }
  }
  return problems;
}
