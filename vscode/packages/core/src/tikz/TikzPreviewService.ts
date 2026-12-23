import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  type AcadusWorkspace,
  type CancellationToken,
  CancellationTokenSource,
  NEVER_CANCELLED,
  type ProcessResult,
  processSucceeded,
  serviceKey,
} from '../contracts';
import { type TikzContext, TikzContextServiceKey } from './TikzContextService';
import { TikzGraphicsServiceKey } from './TikzGraphicsService';
import {
  collectDefinitions,
  documentStart,
  findTikzPictures,
  graphicsNames,
  keepLines,
  stripComments,
} from './tex';
import { readValues, substituteValues } from './values';

export type TikzExportFormat = 'pdf' | 'svg' | 'png' | 'tex';

export interface TikzPreviewRequest {
  /** Absolute path of the document. */
  readonly file: string;
  /** Its current text. */
  readonly source: string;
  /** Which picture, from 0. */
  readonly figureIndex: number;
}

export interface TikzPreviewProblem {
  message: string;
  /** Line in the document (from 1), when TeX named one that is in it. */
  line?: number;
}

export interface TikzFailure {
  ok: false;
  /** `no-tex`: a needed program is not installed. `cancelled`: a newer preview replaced this one. */
  kind: 'no-tex' | 'cancelled' | 'failed';
  problems: TikzPreviewProblem[];
  log?: string;
}

export type TikzPreviewResult = { ok: true; svg: string; durationMs: number } | TikzFailure;
export type TikzExportResult = { ok: true; data: Uint8Array } | TikzFailure;

type Program = 'latex' | 'pdflatex' | 'lualatex' | 'xelatex';

const PICTURE = 'acadus-tikz-picture.tex';
const DEFINITIONS = 'acadus-tikz-definitions.tex';
const PREAMBLE = 'acadus-tikz-preamble.tex';
const DUMP = 'acadus-tikz-dump.tex';
const JOB = 'acadus-tikz-preview';
const TIME_LIMIT_MS = 60_000;
const LOG_TAIL = 6000;
const KEPT_FORMATS = 8;
/** Packages that change how a picture looks, kept in the standalone export. Layout and venue packages are not. */
const STANDALONE_PACKAGES =
  /^(amsmath|amssymb|amsfonts|mathtools|bm|bbm|dsfont|xcolor|color|graphicx|tikz[\w-]*|pgf[\w-]*|fontenc|inputenc|times|helvet|courier|mathptmx|newtxtext|newtxmath|libertine|lmodern|siunitx|nicefrac|array|multirow|booktabs|fontspec|unicode-math)$/;

class Cancelled extends Error {}
class Failed extends Error {
  constructor(readonly failure: TikzFailure) {
    super(failure.problems[0]?.message ?? failure.kind);
  }
}

/** Everything one compile needs, worked out before a program runs. */
interface Job {
  readonly context: TikzContext;
  readonly preamble: string;
  readonly definitions: string;
  readonly picture: string;
  /** The values file, part of the format's identity because `acadus.sty` reads it while dumping. */
  readonly values: string;
  /** The program the preamble or a setting asks for, when it is not pdfTeX. */
  readonly unicode: 'lualatex' | 'xelatex' | undefined;
  /** The picture includes a file that only pdfTeX reads without outside programs. */
  readonly needsPdf: boolean;
}

export interface TikzPreviewOptions {
  timeLimitMs?: number;
}

export class TikzPreviewService {
  private readonly running = new Map<string, CancellationTokenSource>();
  private readonly versions = new Map<string, Promise<string>>();

  constructor(
    private readonly workspace: AcadusWorkspace,
    private readonly options: TikzPreviewOptions = {},
  ) {}

  private get fs() {
    return this.workspace.platform.fs;
  }

  /** The SVG TeX makes of one picture. A newer call for the same file cancels an older one. */
  async preview(
    request: TikzPreviewRequest,
    token: CancellationToken = NEVER_CANCELLED,
  ): Promise<TikzPreviewResult> {
    this.running.get(request.file)?.cancel();
    const source = new CancellationTokenSource(token);
    this.running.set(request.file, source);
    const started = this.workspace.platform.clock.now();
    try {
      const svg = await this.compile(request, 'svg', source.token);
      return {
        ok: true,
        svg: Buffer.from(svg).toString('utf8'),
        durationMs: this.workspace.platform.clock.now() - started,
      };
    } catch (error) {
      return this.failure(error);
    } finally {
      if (this.running.get(request.file) === source) this.running.delete(request.file);
      source.dispose();
    }
  }

  /** The picture as a file of the given format. The caller writes it where the person chose. */
  async export(
    request: TikzPreviewRequest,
    format: TikzExportFormat,
    token: CancellationToken = NEVER_CANCELLED,
  ): Promise<TikzExportResult> {
    try {
      if (format === 'tex') {
        return { ok: true, data: Buffer.from(standalone(await this.prepare(request))) };
      }
      return { ok: true, data: await this.compile(request, format, token) };
    } catch (error) {
      return this.failure(error);
    }
  }

  dispose(): void {
    for (const source of this.running.values()) source.cancel();
    this.running.clear();
  }

  private failure(error: unknown): TikzFailure {
    if (error instanceof Cancelled) return { ok: false, kind: 'cancelled', problems: [] };
    if (error instanceof Failed) return error.failure;
    return {
      ok: false,
      kind: 'failed',
      problems: [{ message: error instanceof Error ? error.message : String(error) }],
    };
  }

  private async prepare(request: TikzPreviewRequest): Promise<Job> {
    const { file, source } = request;
    const context = await this.workspace.get(TikzContextServiceKey).contextFor(file, source);
    const pictures = findTikzPictures(source);
    const picture = pictures[request.figureIndex];
    if (!picture) {
      throw new Failed({
        ok: false,
        kind: 'failed',
        problems: [{ message: 'The document has no TikZ picture.' }],
      });
    }
    const from = context.ownPreamble ? documentStart(source) : 0;
    const definitions = collectDefinitions(source, pictures).filter(
      (d) => d.from >= from && d.to <= picture.from,
    );

    const { values, content } = await readValues(this.workspace, context.rootDir);
    const substitute = (text: string): string => substituteValues(text, values);

    let preamble = context.preamble.trimEnd();
    if (!/\\documentclass/.test(stripComments(preamble))) {
      preamble = '\\documentclass{article}\\usepackage{amsmath}';
    }
    // `standalone` crops by itself and would fight the cropping done here.
    preamble = preamble.replace(
      /(\\documentclass\s*(?:\[[^\]]*\])?\s*)\{standalone\}/,
      '$1{article}',
    );
    const pictureText = substitute(keepLines(source, [picture]));
    const definitionsText = substitute(keepLines(source, definitions));
    const code = stripComments(`${context.inlined}\n${preamble}`);
    const loads = (name: string): boolean =>
      new RegExp(
        `\\\\(?:usepackage|RequirePackage)\\s*(?:\\[[^\\]]*\\])?\\s*\\{[^}]*(?<![\\w-])(?:${name})(?![\\w-])`,
      ).test(code);
    const needed: string[] = [];
    if (!loads('tikz|pgfplots')) needed.push('\\usepackage{tikz}');
    const names = graphicsNames(`${definitionsText}\n${pictureText}`);
    if (names.length > 0 && !loads('graphicx')) needed.push('\\usepackage{graphicx}');
    if (needed.length > 0) preamble += `\n${needed.join('')}`;

    let needsPdf = false;
    for (const name of names) {
      const found = await this.workspace.get(TikzGraphicsServiceKey).locate(file, name, source);
      if (found.status !== 'found' || !/\.eps$/i.test(found.file)) needsPdf = true;
    }
    return {
      context,
      preamble,
      definitions: definitionsText,
      picture: pictureText,
      values: content,
      unicode: this.unicodeProgram(context, source),
      needsPdf,
    };
  }

  private unicodeProgram(context: TikzContext, source: string): 'lualatex' | 'xelatex' | undefined {
    const magic = /%\s*!TEX\s+(?:TS-)?program\s*=\s*(lualatex|xelatex)/i.exec(
      `${context.preamble}\n${source}`,
    );
    if (magic) return (magic[1] as string).toLowerCase() as 'lualatex' | 'xelatex';
    const engine = this.workspace.platform.settings.get('acadus.latex.engine');
    if (engine === 'lualatex' || engine === 'xelatex') return engine;
    const code = stripComments(`${context.inlined}\n${source}`);
    if (
      /\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\b(fontspec|unicode-math|polyglossia|luacode|luatexbase)\b|\\directlua|\\usetikzlibrary\s*\{[^}]*graphdrawing/.test(
        code,
      )
    )
      return 'lualatex';
    return undefined;
  }

  private async compile(
    request: TikzPreviewRequest,
    format: 'svg' | 'png' | 'pdf',
    token: CancellationToken,
  ): Promise<Uint8Array> {
    const job = await this.prepare(request);
    const deadline = Date.now() + (this.options.timeLimitMs ?? TIME_LIMIT_MS);
    const dir = await this.fs.makeTempDir('acadus-tikz-');
    try {
      const run = new Run(this.workspace, job, dir, token, deadline);
      // latex and dvisvgm are the faster way to SVG. pdfTeX reads PDF, PNG and JPG files by itself.
      if (format === 'svg' && !job.needsPdf && !job.unicode) {
        const dvi = await this.typeset(run, 'latex');
        if (dvi) {
          const out = path.join(dir, 'picture.svg');
          const converted = await run.process(
            ['dvisvgm', '--page=1', '--no-fonts', '--exact', '--bbox=min', `--output=${out}`, dvi],
            job.context.rootDir,
          );
          const svg = processSucceeded(converted)
            ? await this.fs.readFile(out).catch(() => undefined)
            : undefined;
          if (svg) return svg;
        }
      }
      const pdf = await this.typeset(run, job.unicode ?? 'pdflatex');
      if (!pdf) throw noProgram(job.unicode ?? 'pdflatex');
      if (format === 'pdf') return await this.fs.readFile(pdf);
      const out = path.join(dir, `picture.${format}`);
      const commands =
        format === 'svg'
          ? [
              ['pdftocairo', '-svg', '-f', '1', '-l', '1', pdf, out],
              ['dvisvgm', '--pdf', '--no-fonts', `--output=${out}`, pdf],
            ]
          : [
              [
                'pdftocairo',
                '-png',
                '-r',
                '300',
                '-singlefile',
                '-transp',
                pdf,
                out.replace(/\.png$/, ''),
              ],
            ];
      for (const argv of commands) {
        const converted = await run.process(argv, job.context.rootDir);
        if (!processSucceeded(converted)) continue;
        const data = await this.fs.readFile(out).catch(() => undefined);
        if (data) return data;
      }
      throw new Failed({
        ok: false,
        kind: 'no-tex',
        problems: [
          {
            message:
              'Turning the compiled picture into an image needs pdftocairo (part of poppler).',
          },
        ],
      });
    } finally {
      await this.fs.remove(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /**
   * Runs TeX once and returns the DVI or PDF file, or `undefined` when the program is not installed. A TeX
   * error throws with the lines of the document.
   */
  private async typeset(run: Run, program: Program): Promise<string | undefined> {
    const { job, dir } = run;
    const dviMode = program === 'latex';
    const header = [
      '\\PassOptionsToPackage{draft}{hyperref}',
      ...(dviMode
        ? [
            '\\def\\pgfsysdriver{pgfsys-dvisvgm.def}',
            ...['graphicx', 'graphics', 'xcolor', 'color'].map(
              (p) => `\\PassOptionsToPackage{dvisvgm}{${p}}`,
            ),
          ]
        : []),
    ].join('');
    // The header shares line 1 with the preamble, so the preamble's line numbers stay the document's.
    const preamble = `${header}${job.preamble}\n`;
    await this.fs.writeFile(path.join(dir, PREAMBLE), preamble);
    await this.fs.writeFile(path.join(dir, DEFINITIONS), job.definitions);
    await this.fs.writeFile(path.join(dir, PICTURE), job.picture);
    const output = path.join(dir, `${JOB}.${dviMode ? 'dvi' : 'pdf'}`);

    const format =
      program === 'latex' || program === 'pdflatex'
        ? await this.formatFor(run, program, preamble)
        : undefined;
    const attempt = async (name: string | undefined): Promise<ProcessResult> => {
      await this.fs.writeFile(path.join(dir, `${JOB}.tex`), body(name === undefined));
      await this.fs.remove(output, { force: true });
      return await run.process(
        [
          program,
          ...(name === undefined ? [] : [`-fmt=${name}`]),
          `-output-directory=${dir}`,
          `-jobname=${JOB}`,
          '-interaction=nonstopmode',
          '-halt-on-error',
          '-file-line-error',
          '-no-shell-escape',
          `${JOB}.tex`,
        ],
        job.context.rootDir,
      );
    };

    let result = await attempt(format?.name);
    if (result.startError) return undefined;
    let problems = await this.problemsOf(run, result);
    // An error that is not the picture's may come from the dumped preamble: compile it in full instead.
    if (format && !processSucceeded(result) && !problems.some((p) => p.line !== undefined)) {
      result = await attempt(undefined);
      if (processSucceeded(result)) await this.fs.writeFile(format.failed, '');
      problems = await this.problemsOf(run, result);
    }
    if (processSucceeded(result) && (await this.fs.stat(output))) return output;
    throw new Failed({
      ok: false,
      kind: 'failed',
      problems:
        problems.length > 0 ? problems : [{ message: 'TeX produced no page for this picture.' }],
      log: (await this.logOf(dir, result)).slice(-LOG_TAIL),
    });
  }

  private async logOf(dir: string, result: ProcessResult): Promise<string> {
    return await this.fs.readText(path.join(dir, `${JOB}.log`)).catch(() => result.stdout);
  }

  private async problemsOf(run: Run, result: ProcessResult): Promise<TikzPreviewProblem[]> {
    if (processSucceeded(result)) return [];
    // The terminal output is not wrapped as often as the log is.
    return texProblems(result.stdout, run.job.context);
  }

  /** Asked once per program, outside any one compile, so that a cancelled preview cannot fail it for another. */
  private version(program: Program): Promise<string> {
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

  /**
   * The preamble dumped as a TeX format, which halves the time of a compile. Kept by the hash of everything
   * the preamble reads. `undefined` when this preamble cannot be dumped.
   */
  private async formatFor(
    run: Run,
    program: 'latex' | 'pdflatex',
    preamble: string,
  ): Promise<{ name: string; failed: string } | undefined> {
    const folder = path.join(this.workspace.platform.env.cacheDir, 'tikz', 'formats');
    const hash = createHash('sha256');
    for (const part of [
      program,
      await this.version(program),
      preamble,
      run.job.values,
      ...run.job.context.dependencies.map((d) => d.content),
    ]) {
      hash.update(part).update('\0');
    }
    const name = `acadus-${hash.digest('hex').slice(0, 24)}`;
    const file = path.join(folder, `${name}.fmt`);
    const failed = path.join(folder, `${name}.failed`);
    if (await this.fs.stat(failed)) return undefined;
    run.formats = folder;
    const inputs = path.join(folder, `${name}.inputs.json`);
    if ((await this.fs.stat(file)) && (await this.unchanged(inputs))) return { name, failed };

    await this.fs.writeFile(path.join(run.dir, DUMP), `${preamble}\\dump\n`);
    const result = await run.process(
      [
        program,
        '-ini',
        `-jobname=${name}`,
        `-output-directory=${run.dir}`,
        '-interaction=nonstopmode',
        '-halt-on-error',
        '-no-shell-escape',
        '-recorder',
        `&${program}`,
        DUMP,
      ],
      run.job.context.rootDir,
    );
    if (result.startError) return undefined;
    const dumped = path.join(run.dir, `${name}.fmt`);
    if (!processSucceeded(result) || !(await this.fs.stat(dumped))) {
      await this.fs.writeFile(failed, '');
      return undefined;
    }
    await this.fs.mkdir(folder);
    // Another window may read the folder meanwhile: the format appears complete or not at all.
    const partial = path.join(folder, `${name}.${path.basename(run.dir)}.tmp`);
    await this.fs.copy(dumped, partial);
    await this.fs.rename(partial, file);
    await this.fs.writeFileAtomic(
      inputs,
      Buffer.from(JSON.stringify(await this.inputsOf(run, path.join(run.dir, `${name}.fls`)))),
    );
    await this.prune(folder);
    return { name, failed };
  }

  /**
   * The files a dump read, each with its time and size. They include what the preamble loads that is not part of
   * the hash, such as a class or a TikZ library of the project.
   */
  private async inputsOf(run: Run, recorded: string): Promise<[string, string][]> {
    const files = new Set<string>();
    for (const line of (await this.fs.readText(recorded).catch(() => '')).split(/\r?\n/)) {
      if (!line.startsWith('INPUT ')) continue;
      const file = path.resolve(run.job.context.rootDir, line.slice('INPUT '.length));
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

/** The programs of one compile: shared time limit, cancellation and search paths. */
class Run {
  /** Folder of dumped formats, once one is in use. */
  formats: string | undefined;

  constructor(
    private readonly workspace: AcadusWorkspace,
    readonly job: Job,
    readonly dir: string,
    private readonly token: CancellationToken,
    private readonly deadline: number,
  ) {}

  async process(argv: string[], cwd: string): Promise<ProcessResult> {
    if (this.token.isCancellationRequested) throw new Cancelled();
    const { process: runner, resources, env } = this.workspace.platform;
    const remaining = this.deadline - Date.now();
    const timeout = new Failed({
      ok: false,
      kind: 'failed',
      problems: [{ message: 'TeX took too long and was stopped.' }],
    });
    if (remaining <= 0) throw timeout;
    const sep = env.pathSeparator;
    const result = await runner.run({
      argv,
      cwd,
      env: {
        // The trailing separator keeps TeX's own search path. The last entry holds `acadus.sty`.
        // TeX wraps its output at 79 characters, which would split file names and messages.
        max_print_line: '2000',
        error_line: '254',
        half_error_line: '238',
        TEXINPUTS: [this.dir, '.', resources.path('latex'), ''].join(sep),
        ...(this.formats === undefined ? {} : { TEXFORMATS: `${this.formats}${sep}` }),
      },
      timeoutMs: remaining,
      token: this.token,
    });
    if (result.cancelled) throw new Cancelled();
    if (result.timedOut) throw timeout;
    // Not permitted to start, as in an untrusted workspace: say that, not that the program is missing.
    if (result.startError?.code === 'EPERM') {
      throw new Failed({
        ok: false,
        kind: 'failed',
        problems: [{ message: result.startError.message }],
      });
    }
    return result;
  }
}

function noProgram(program: string): Failed {
  return new Failed({
    ok: false,
    kind: 'no-tex',
    problems: [
      {
        message: `${program} was not found. Install a TeX distribution to see the compiled picture.`,
      },
    ],
  });
}

/** The document TeX compiles: the picture in a box, shipped out at exactly its size. */
function body(withPreamble: boolean): string {
  return [
    ...(withPreamble ? [`\\input{${PREAMBLE}}`] : []),
    '\\begin{document}',
    '\\providecommand{\\acadusvalue}[1]{\\textbf{??}}',
    // icml2026.sty warns at the end of a document that never printed the affiliations, and the warning does not
    // survive the shipout below.
    '\\ifcsname icml@noticeprintedtrue\\endcsname\\csname icml@noticeprintedtrue\\endcsname\\fi',
    '\\ifdefined\\tikzexternaldisable\\tikzexternaldisable\\fi',
    `\\input{${DEFINITIONS}}`,
    '\\newbox\\acadustikzbox',
    `\\setbox\\acadustikzbox\\hbox{\\input{${PICTURE}}\\unskip}`,
    '\\dimen0=\\dimexpr\\wd\\acadustikzbox+4pt\\relax',
    '\\dimen2=\\dimexpr\\ht\\acadustikzbox+\\dp\\acadustikzbox+4pt\\relax',
    '\\ifdefined\\pdfpagewidth\\pdfpagewidth=\\dimen0 \\pdfpageheight=\\dimen2 \\fi',
    '\\ifdefined\\pagewidth\\pagewidth=\\dimen0 \\pageheight=\\dimen2 \\fi',
    '\\hoffset=-1in \\voffset=-1in',
    '\\shipout\\vbox{\\kern2pt\\hbox{\\kern2pt\\box\\acadustikzbox}}',
    '\\end{document}',
    '',
  ].join('\n');
}

/** The errors of a TeX run made with `-file-line-error`, with the document's line numbers. */
export function texProblems(
  output: string,
  context: Pick<TikzContext, 'ownPreamble' | 'rootFile'>,
): TikzPreviewProblem[] {
  const lines = output.split(/\r?\n/);
  const problems: TikzPreviewProblem[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < lines.length && problems.length < 5; i++) {
    const located = /^(.*?\.(?:tex|sty|cls|def|cfg|code\.tex|tikz)):(\d+): (.*)$/.exec(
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
    const problem: TikzPreviewProblem = { message };
    if (located) {
      const name = path.basename((located[1] as string).replaceAll('\\', '/'));
      const line = Number(located[2]);
      if (name === PICTURE || name === DEFINITIONS) problem.line = line;
      else if (name === PREAMBLE || name === DUMP) {
        if (context.ownPreamble) problem.line = line;
        else if (context.rootFile)
          problem.message = `In the preamble of ${path.basename(context.rootFile)}: ${message}`;
      } else if (name !== `${JOB}.tex`) problem.message = `In ${name}, line ${line}: ${message}`;
    }
    const key = `${problem.line ?? ''} ${problem.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      problems.push(problem);
    }
  }
  return problems;
}

/** A `.tex` file that compiles the picture on its own, with the styles and macros it takes from the paper. */
function standalone(job: Job): string {
  const inlined = job.context.inlined;
  const packages = new Set<string>();
  for (const match of stripComments(inlined).matchAll(
    /\\usepackage\s*(\[[^\]]*\])?\s*\{([^}]*)\}/g,
  )) {
    for (const name of (match[2] as string).split(',').map((n) => n.trim())) {
      if (STANDALONE_PACKAGES.test(name) && name !== 'tikz')
        packages.add(`\\usepackage${match[1] ?? ''}{${name}}`);
    }
  }
  const definitions = collectDefinitions(
    inlined.slice(0, documentStart(inlined) < 0 ? undefined : documentStart(inlined)),
  ).map((d) => d.text);
  const local = collectDefinitions(job.definitions).map((d) => d.text);
  const picture = job.picture.split('\n');
  const first = picture.findIndex((line) => line !== '%');
  let last = picture.length - 1;
  while (last > first && picture[last] === '%') last--;
  const all = [...definitions, ...local];
  return [
    '\\documentclass[border=2pt]{standalone}',
    '\\usepackage{tikz}',
    ...packages,
    ...(all.length > 0 ? ['\\makeatletter', ...all, '\\makeatother'] : []),
    '\\begin{document}',
    ...picture.slice(first, last + 1),
    '\\end{document}',
    '',
  ].join('\n');
}

export const TikzPreviewServiceKey = serviceKey<TikzPreviewService>('acadus.tikz.preview');
