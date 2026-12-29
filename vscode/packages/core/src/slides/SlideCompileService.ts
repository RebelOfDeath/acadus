import { createHash } from 'node:crypto';
import path from 'node:path';
import type { MarkedSource } from '@acadus/slides';
import {
  type AcadusWorkspace,
  type CancellationToken,
  CancellationTokenSource,
  NEVER_CANCELLED,
  type ProcessResult,
  processSucceeded,
  serviceKey,
} from '../contracts';
import {
  noTexProgram,
  TexFailed,
  type TexFailure,
  texErrors,
  texFailure,
  type TexFormat,
  TexFormats,
  type TexProblem,
  type TexProgram,
  TexRun,
  unicodeProgram,
} from '../latex/TexRun';
import { stripComments } from '../tikz/tex';
import { type TikzContext, TikzContextServiceKey } from '../tikz/TikzContextService';
import { readValues } from '../tikz/values';

/**
 * `slide`: one slide, compiled once with the auxiliary files of the last deck. `deck`: all slides, as often as
 * references need. `layer`: all slides with a part hidden, for an export.
 */
export type SlideCompileScope = 'slide' | 'deck' | 'layer';

export interface SlideCompileRequest {
  /** Absolute path of the document. */
  readonly file: string;
  /** Its current text, which names the engine. */
  readonly source: string;
  readonly marked: MarkedSource;
  readonly scope: SlideCompileScope;
  /** Who asks, when compiles of one scope may run side by side: only one with the same name is cancelled. */
  readonly lane?: string;
}

/** A slide that is taller than the page. */
export interface OverfullBox {
  /** Line in the document (from 1), usually that of `\end{frame}`. */
  line: number;
  /** How much too tall, in cm. */
  cm: number;
}

export interface CompiledSlides {
  pdf: Uint8Array;
  /** What the marks wrote, for `parseMarks`. */
  marks: string;
  overfull: OverfullBox[];
}

export type SlideCompileResult =
  | (CompiledSlides & { ok: true; durationMs: number })
  /** `partial` holds the pages TeX made in spite of the errors. */
  | (TexFailure & { partial?: CompiledSlides });

const PREAMBLE = 'acadus-slides-preamble.tex';
const DUMP = 'acadus-slides-dump.tex';
const BODY = 'acadus-slides-body.tex';
const VALUES = 'acadus-slides-values.tex';
const JOB = 'acadus-slides';
const SLIDE_LIMIT_MS = 60_000;
const DECK_LIMIT_MS = 240_000;
const LOG_TAIL = 6000;
const MAX_PASSES = 5;
const KEPT_DECKS = 40;
/** What one compile leaves for the next: labels, page counts, the outline and the bibliography. */
const AUXILIARY = ['aux', 'nav', 'toc', 'snm', 'out', 'bbl'] as const;

/** A value that is not generated yet shows as `??`, also when the deck does not load `acadus.sty`. */
const VALUE_MACRO =
  '\\providecommand{\\acadusvalue}[1]{}\\renewcommand{\\acadusvalue}[1]{\\ifcsname acadus@#1\\endcsname\\csname acadus@#1\\endcsname\\else\\textbf{??}\\fi}\n';

interface Auxiliary {
  files: Partial<Record<string, string>>;
  /** Hash of what the bibliography was made from. */
  bibliography?: string;
}

interface Job {
  readonly request: SlideCompileRequest;
  readonly context: TikzContext;
  readonly program: Exclude<TexProgram, 'latex'>;
  readonly preamble: string;
  readonly values: string;
}

export interface SlideCompileOptions {
  timeLimitMs?: number;
}

/** Compiles marked copies of a deck. The copies and all files TeX writes stay in a temporary folder. */
export class SlideCompileService {
  private readonly running = new Map<string, CancellationTokenSource>();
  private readonly auxiliary = new Map<string, Auxiliary>();
  private readonly formats: TexFormats;

  constructor(
    private readonly workspace: AcadusWorkspace,
    private readonly options: SlideCompileOptions = {},
  ) {
    this.formats = new TexFormats(workspace, 'slides', { shared: true });
  }

  private get fs() {
    return this.workspace.platform.fs;
  }

  /** Runs TeX. A newer call for the same file, scope and lane cancels an older one. */
  async compile(
    request: SlideCompileRequest,
    token: CancellationToken = NEVER_CANCELLED,
  ): Promise<SlideCompileResult> {
    const key = `${request.scope}\0${request.lane ?? ''}\0${request.file}`;
    this.running.get(key)?.cancel();
    const source = new CancellationTokenSource(token);
    this.running.set(key, source);
    const started = this.workspace.platform.clock.now();
    try {
      const result = await this.run(await this.prepare(request), source.token);
      return 'ok' in result
        ? result
        : { ok: true, ...result, durationMs: this.workspace.platform.clock.now() - started };
    } catch (error) {
      return texFailure(error);
    } finally {
      if (this.running.get(key) === source) this.running.delete(key);
      source.dispose();
    }
  }

  dispose(): void {
    for (const source of this.running.values()) source.cancel();
    this.running.clear();
    this.formats.dispose();
  }

  private async prepare(request: SlideCompileRequest): Promise<Job> {
    const context = await this.workspace
      .get(TikzContextServiceKey)
      .contextFor(request.file, request.source);
    const { content } = await readValues(this.workspace, context.rootDir);
    const unicode = unicodeProgram(
      this.workspace,
      `${context.preamble}\n${request.source}`,
      stripComments(`${context.inlined}\n${request.source}`),
    );
    return {
      request,
      context,
      program: unicode ?? 'pdflatex',
      preamble: `${request.marked.preamble.trimEnd()}\n`,
      values: `${content.trimEnd()}\n${VALUE_MACRO}`,
    };
  }

  private async run(
    job: Job,
    token: CancellationToken,
  ): Promise<CompiledSlides | (TexFailure & { partial?: CompiledSlides })> {
    const { scope, file } = job.request;
    const limit = this.options.timeLimitMs ?? (scope === 'slide' ? SLIDE_LIMIT_MS : DECK_LIMIT_MS);
    const dir = await this.fs.makeTempDir('acadus-slides-');
    try {
      const run = new TexRun(this.workspace, job.context.rootDir, dir, token, Date.now() + limit);
      await this.fs.writeFile(path.join(dir, PREAMBLE), job.preamble);
      await this.fs.writeFile(path.join(dir, BODY), job.request.marked.body);
      await this.fs.writeFile(path.join(dir, VALUES), job.values);
      const format = await this.format(run, job);
      const known = await this.load(file);
      const typeset = new Typesetting(this.workspace, run, job, format);

      let result = await typeset.pass(known.files);
      // An error outside the document may come from old auxiliary files or from the dumped preamble.
      if (result.failure && !result.inDocument && Object.keys(known.files).length > 0) {
        result = await typeset.pass({});
      }
      if (result.failure && !result.inDocument && format) {
        typeset.format = undefined;
        result = await typeset.pass({});
        if (!result.failure) await this.fs.writeFile(format.failed, '');
      }

      let before = result.seeds;
      let bibliography = known.bibliography;
      for (let pass = 1; scope !== 'slide' && !result.failure; pass++) {
        const made = await this.bibliography(run, job, bibliography, result.files);
        bibliography = made.key;
        const files = made.bbl === undefined ? result.files : { ...result.files, bbl: made.bbl };
        if (same(before, files) || pass >= MAX_PASSES) break;
        before = files;
        result = await typeset.pass(files);
      }
      // The files of a failed compile are better than none, for page counts and the outline.
      if (scope === 'deck' && (!result.failure || Object.keys(known.files).length === 0)) {
        if (result.pages) await this.save(file, { files: result.files, bibliography });
      }

      const pdf = await this.fs.readFile(path.join(dir, `${JOB}.pdf`)).catch(() => undefined);
      const marks = await this.fs.readText(path.join(dir, `${JOB}.marks`)).catch(() => '');
      const pages =
        pdf && pdf.length > 0 && result.pages
          ? { pdf, marks, overfull: overfullBoxes(result.output) }
          : undefined;
      if (result.failure) {
        return pages ? { ...result.failure, partial: pages } : result.failure;
      }
      if (!pages) {
        throw new TexFailed({
          ok: false,
          kind: 'failed',
          problems: [{ message: 'TeX produced no page for this deck.' }],
          log: result.output.slice(-LOG_TAIL),
        });
      }
      return pages;
    } finally {
      await this.fs.remove(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async format(run: TexRun, job: Job): Promise<TexFormat | undefined> {
    if (job.program !== 'pdflatex') return undefined;
    // Values are read again after the format is loaded, so a new number does not need a new format.
    const setting = this.workspace.platform.settings.get('acadus.latex.generatedValuesPath');
    const values = [
      this.workspace.resolve(setting),
      path.join(job.context.rootDir, 'acadus-values.tex'),
      path.resolve(job.context.rootDir, '..', 'acadus-values.tex'),
    ];
    return await this.formats.formatFor(run, {
      program: 'pdflatex',
      preamble: job.preamble,
      parts: [
        job.context.rootDir,
        ...job.context.dependencies.filter((d) => !values.includes(d.file)).map((d) => d.content),
      ],
      dumpFile: DUMP,
      ignored: new Set(values),
    });
  }

  /** Runs BibTeX or biber when the citations or the `.bib` files changed. Without the program, keys show. */
  private async bibliography(
    run: TexRun,
    job: Job,
    known: string | undefined,
    files: Auxiliary['files'],
  ): Promise<{ key: string | undefined; bbl?: string }> {
    const bcf = await this.fs.readText(path.join(run.dir, `${JOB}.bcf`)).catch(() => undefined);
    const aux = files['aux'] ?? '';
    const wanted = aux.split('\n').filter((l) => /^\\(citation|bibdata|bibstyle)\b/.test(l));
    if (bcf === undefined && !wanted.some((l) => l.startsWith('\\bibdata'))) {
      return { key: undefined };
    }
    const databases =
      bcf === undefined
        ? wanted.flatMap((l) => /^\\bibdata\{([^}]*)\}/.exec(l)?.[1]?.split(',') ?? [])
        : [...bcf.matchAll(/<bcf:datasource[^>]*>([^<]*)</g)].map((m) => m[1] as string);
    const hash = createHash('sha256').update(bcf ?? wanted.join('\n'));
    for (const name of databases) {
      const file = path.resolve(job.context.rootDir, name.endsWith('.bib') ? name : `${name}.bib`);
      hash.update('\0').update(await this.fs.readFile(file).catch(() => new Uint8Array()));
    }
    const key = hash.digest('hex');
    if (key === known && files['bbl'] !== undefined) return { key };
    const sep = this.workspace.platform.env.pathSeparator;
    const search = [job.context.rootDir, ''].join(sep);
    await run.process(
      bcf === undefined
        ? ['bibtex', JOB]
        : [
            'biber',
            '--quiet',
            `--input-directory=${run.dir}`,
            `--output-directory=${run.dir}`,
            JOB,
          ],
      bcf === undefined ? run.dir : job.context.rootDir,
      { BIBINPUTS: search, BSTINPUTS: search },
    );
    const bbl = await this.fs.readText(path.join(run.dir, `${JOB}.bbl`)).catch(() => undefined);
    return { key, ...(bbl === undefined ? {} : { bbl }) };
  }

  // The auxiliary files are kept on disk too: a command line tool starts anew for each slide it shows.
  private auxiliaryFile(file: string): string {
    const name = createHash('sha256').update(file).digest('hex').slice(0, 24);
    return path.join(this.workspace.platform.env.cacheDir, 'slides', 'aux', `${name}.json`);
  }

  private async load(file: string): Promise<Auxiliary> {
    const known = this.auxiliary.get(file);
    if (known) return known;
    try {
      const read = JSON.parse(await this.fs.readText(this.auxiliaryFile(file))) as Auxiliary;
      if (typeof read.files !== 'object' || read.files === null) return { files: {} };
      this.auxiliary.set(file, read);
      return read;
    } catch {
      return { files: {} };
    }
  }

  private async save(file: string, found: Auxiliary): Promise<void> {
    const known = this.auxiliary.get(file);
    this.auxiliary.set(file, found);
    if (known && known.bibliography === found.bibliography && same(known.files, found.files))
      return;
    const target = this.auxiliaryFile(file);
    try {
      await this.fs.writeFileAtomic(target, JSON.stringify(found));
      const kept: { file: string; mtime: number }[] = [];
      for (const entry of await this.fs.readDir(path.dirname(target))) {
        const old = path.join(path.dirname(target), entry.name);
        if (entry.name.endsWith('.json'))
          kept.push({ file: old, mtime: (await this.fs.stat(old))?.mtimeMs ?? 0 });
      }
      kept.sort((a, b) => b.mtime - a.mtime);
      for (const old of kept.slice(KEPT_DECKS)) await this.fs.remove(old.file, { force: true });
    } catch {
      // The copy in memory serves this session.
    }
  }
}

interface Pass {
  failure?: TexFailure;
  /** TeX named a line of the document in an error. */
  inDocument: boolean;
  output: string;
  seeds: Auxiliary['files'];
  files: Auxiliary['files'];
  pages: boolean;
}

/** The runs of TeX of one compile. */
class Typesetting {
  constructor(
    private readonly workspace: AcadusWorkspace,
    private readonly run: TexRun,
    private readonly job: Job,
    public format: TexFormat | undefined,
  ) {}

  async pass(seeds: Auxiliary['files']): Promise<Pass> {
    const { fs } = this.workspace.platform;
    const { dir } = this.run;
    const file = (extension: string): string => path.join(dir, `${JOB}.${extension}`);
    for (const extension of AUXILIARY) {
      const text = seeds[extension];
      if (text === undefined) await fs.remove(file(extension), { force: true });
      else await fs.writeFile(file(extension), text);
    }
    await fs.remove(file('pdf'), { force: true });
    await fs.remove(file('marks'), { force: true });
    await fs.writeFile(
      file('tex'),
      `${this.format ? '' : `\\input{${PREAMBLE}}`}\\input{${VALUES}}\\input{${BODY}}\n`,
    );
    const { program } = this.job;
    const result = await this.run.process([
      program,
      ...(this.format ? [`-fmt=${this.format.name}`] : []),
      `-output-directory=${dir}`,
      `-jobname=${JOB}`,
      '-interaction=nonstopmode',
      '-file-line-error',
      '-no-shell-escape',
      `${JOB}.tex`,
    ]);
    if (result.startError) throw noTexProgram(program, 'the slides');
    const files: Auxiliary['files'] = {};
    for (const extension of AUXILIARY) {
      const text = await fs.readText(file(extension)).catch(() => undefined);
      if (text !== undefined) files[extension] = text;
    }
    const pages = ((await fs.stat(file('pdf')))?.size ?? 0) > 0;
    const base = { output: result.stdout, seeds, files, pages };
    if (processSucceeded(result)) return { ...base, inDocument: false };
    const { problems, inDocument } = slideProblems(
      result.stdout,
      this.job.context,
      this.job.request.source,
    );
    return {
      ...base,
      inDocument,
      failure: {
        ok: false,
        kind: 'failed',
        problems: problems.length > 0 ? problems : [{ message: 'TeX stopped without a message.' }],
        log: (await this.log(file('log'), result)).slice(-LOG_TAIL),
      },
    };
  }

  private async log(file: string, result: ProcessResult): Promise<string> {
    return await this.workspace.platform.fs.readText(file).catch(() => result.stdout);
  }
}

function same(a: Auxiliary['files'], b: Auxiliary['files']): boolean {
  return AUXILIARY.every((extension) => (a[extension] ?? '') === (b[extension] ?? ''));
}

/** The errors of a deck, with the document's line numbers. */
export function slideProblems(
  output: string,
  context: Pick<TikzContext, 'ownPreamble' | 'rootFile'>,
  source = '',
): { problems: TexProblem[]; inDocument: boolean } {
  let inDocument = false;
  const problems = texErrors(output, (name, line, message, after) => {
    if (name === BODY) {
      inDocument = true;
      return inFrame(source, line, message, after);
    }
    if (name === PREAMBLE || name === DUMP) {
      if (context.ownPreamble) return { message, line };
      return context.rootFile
        ? { message: `In the preamble of ${path.basename(context.rootFile)}: ${message}` }
        : { message };
    }
    // Beamer copies the body of a fragile frame to a file of its own and reads that.
    if (name === `${JOB}.vrb`) {
      inDocument = true;
      return { message: `In line ${line} of a fragile slide: ${message}` };
    }
    if (name.startsWith(`${JOB}.`)) return { message };
    return { message: `In ${name}, line ${line}: ${message}` };
  });
  return { problems, inDocument };
}

/**
 * Beamer reads a frame as a whole, so TeX names the line of `\\end{frame}` for every error in it. The text TeX was
 * reading, which it writes below the error, leads to the line itself when it stands once in the frame.
 */
function inFrame(source: string, line: number, message: string, after: string[]): TexProblem {
  const read = after[0] ?? '';
  const command = /(\\[A-Za-z@]+)\s*$/.exec(read)?.[1];
  const said =
    message === 'Undefined control sequence.' && command
      ? `Undefined control sequence ${command}.`
      : message;
  const lines = source.split('\n');
  const context = /^<(?:argument|recently read|to be read again)>(.*)$/.exec(read);
  if (!context || !/\\end\s*\{frame\}/.test(lines[line - 1] ?? '')) return { message: said, line };
  let start = line - 1;
  while (start > 0 && !/\\begin\s*\{frame\}/.test(lines[start] as string)) start--;
  const tail = (context[1] as string).trimEnd();
  for (let length = Math.min(40, tail.length); length >= 3; length--) {
    const piece = tail.slice(-length).trim();
    const found = lines.slice(start, line).flatMap((l, i) => (l.includes(piece) ? [i] : []));
    if (found.length === 1) return { message: said, line: start + (found[0] as number) + 1 };
    if (found.length > 1) break;
  }
  return { message: said, line };
}

/** The frames that TeX found too tall, by the line it names. */
export function overfullBoxes(output: string): OverfullBox[] {
  const found = new Map<number, number>();
  for (const match of output.matchAll(
    /^Overfull \\vbox \(([\d.]+)pt too high\) detected at line (\d+)/gm,
  )) {
    const line = Number(match[2]);
    found.set(line, Math.max(found.get(line) ?? 0, Number(match[1]) / 28.4527559));
  }
  return [...found].map(([line, cm]) => ({ line, cm: Math.round(cm * 100) / 100 }));
}

export const SlideCompileServiceKey = serviceKey<SlideCompileService>('acadus.slides.compile');
