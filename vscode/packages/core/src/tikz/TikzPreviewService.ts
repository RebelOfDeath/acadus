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
import {
  noTexProgram,
  TexFailed,
  type TexFailure,
  texFailure,
  TexFormats,
  type TexProblem,
  type TexProgram,
  texErrors,
  TexRun,
  unicodeProgram,
} from '../latex/TexRun';

export type TikzExportFormat = 'pdf' | 'svg' | 'png' | 'tex';

export interface TikzPreviewRequest {
  /** Absolute path of the document. */
  readonly file: string;
  /** Its current text. */
  readonly source: string;
  /** Which picture, from 0. */
  readonly figureIndex: number;
}

export type TikzPreviewProblem = TexProblem;
export type TikzFailure = TexFailure;

export type TikzPreviewResult = { ok: true; svg: string; durationMs: number } | TikzFailure;
export type TikzExportResult = { ok: true; data: Uint8Array } | TikzFailure;

const PICTURE = 'acadus-tikz-picture.tex';
const DEFINITIONS = 'acadus-tikz-definitions.tex';
const PREAMBLE = 'acadus-tikz-preamble.tex';
const DUMP = 'acadus-tikz-dump.tex';
const JOB = 'acadus-tikz-preview';
const TIME_LIMIT_MS = 60_000;
const LOG_TAIL = 6000;
/** Packages that change how a picture looks, kept in the standalone export. Layout and venue packages are not. */
const STANDALONE_PACKAGES =
  /^(amsmath|amssymb|amsfonts|mathtools|bm|bbm|dsfont|xcolor|color|graphicx|tikz[\w-]*|pgf[\w-]*|fontenc|inputenc|times|helvet|courier|mathptmx|newtxtext|newtxmath|libertine|lmodern|siunitx|nicefrac|array|multirow|booktabs|fontspec|unicode-math)$/;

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
  private readonly formats: TexFormats;

  constructor(
    private readonly workspace: AcadusWorkspace,
    private readonly options: TikzPreviewOptions = {},
  ) {
    this.formats = new TexFormats(workspace, 'tikz');
  }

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
      return texFailure(error);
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
      return texFailure(error);
    }
  }

  dispose(): void {
    for (const source of this.running.values()) source.cancel();
    this.running.clear();
    this.formats.dispose();
  }

  private async prepare(request: TikzPreviewRequest): Promise<Job> {
    const { file, source } = request;
    const context = await this.workspace.get(TikzContextServiceKey).contextFor(file, source);
    const pictures = findTikzPictures(source);
    const picture = pictures[request.figureIndex];
    if (!picture) {
      throw new TexFailed({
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
      unicode: unicodeProgram(
        this.workspace,
        `${context.preamble}\n${source}`,
        stripComments(`${context.inlined}\n${source}`),
      ),
      needsPdf,
    };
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
      const run = new TexRun(this.workspace, job.context.rootDir, dir, token, deadline);
      // latex and dvisvgm are the faster way to SVG. pdfTeX reads PDF, PNG and JPG files by itself.
      if (format === 'svg' && !job.needsPdf && !job.unicode) {
        const dvi = await this.typeset(run, job, 'latex');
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
      const pdf = await this.typeset(run, job, job.unicode ?? 'pdflatex');
      if (!pdf) throw noTexProgram(job.unicode ?? 'pdflatex', 'the compiled picture');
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
      throw new TexFailed({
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
  private async typeset(run: TexRun, job: Job, program: TexProgram): Promise<string | undefined> {
    const { dir } = run;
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
        ? await this.formats.formatFor(run, {
            program,
            preamble,
            parts: [job.values, ...job.context.dependencies.map((d) => d.content)],
            dumpFile: DUMP,
          })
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
    let problems = this.problemsOf(job, result);
    // An error that is not the picture's may come from the dumped preamble: compile it in full instead.
    if (format && !processSucceeded(result) && !problems.some((p) => p.line !== undefined)) {
      result = await attempt(undefined);
      if (processSucceeded(result)) await this.fs.writeFile(format.failed, '');
      problems = this.problemsOf(job, result);
    }
    if (processSucceeded(result) && (await this.fs.stat(output))) return output;
    throw new TexFailed({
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

  private problemsOf(job: Job, result: ProcessResult): TikzPreviewProblem[] {
    if (processSucceeded(result)) return [];
    // The terminal output is not wrapped as often as the log is.
    return texProblems(result.stdout, job.context);
  }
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
  return texErrors(output, (name, line, message) => {
    if (name === PICTURE || name === DEFINITIONS) return { message, line };
    if (name === PREAMBLE || name === DUMP) {
      if (context.ownPreamble) return { message, line };
      return context.rootFile
        ? { message: `In the preamble of ${path.basename(context.rootFile)}: ${message}` }
        : { message };
    }
    return name === `${JOB}.tex`
      ? { message }
      : { message: `In ${name}, line ${line}: ${message}` };
  });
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
