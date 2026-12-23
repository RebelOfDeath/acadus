import { createHash } from 'node:crypto';
import path from 'node:path';
import type { GraphicAsset } from '@acadus/tikz-engine';
import {
  type AcadusWorkspace,
  type CancellationToken,
  processSucceeded,
  serviceKey,
} from '../contracts';
import {
  externalReference,
  type ImageKind,
  naturalSize,
  sniffImage,
  svgSize,
} from './imageFormats';
import { type TikzContext, TikzContextServiceKey } from './TikzContextService';
import { graphicsPaths } from './tex';

/** The largest image that is imported or loaded. */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

const CONVERT_TIMEOUT_MS = 30_000;
/** pdfTeX's `\Gin@extensions`, in the order it tries them. */
const SEARCH_EXTENSIONS = [
  '.pdf',
  '.png',
  '.jpg',
  '.mps',
  '.jpeg',
  '.jbig2',
  '.jb2',
  '.PDF',
  '.PNG',
  '.JPG',
  '.JPEG',
  '.eps',
];
const KNOWN_EXTENSION = /\.(pdf|png|jpg|jpeg|mps|jbig2|jb2|eps|ps|svg|gif|tif|tiff|bmp|webp)$/i;
const FIGURE_FOLDERS = ['figures', 'figs', 'images', 'img'];

/** An image that is now a file of the project. `path` is what `\includegraphics` has to say. */
export interface TikzImportedImage {
  readonly path: string;
  /** Absolute path of the file TeX reads. */
  readonly file: string;
  readonly asset: GraphicAsset;
  /** Set when the file TeX reads differs from the one given. */
  readonly note?: string;
}

export type TikzImportResult =
  | { ok: true; image: TikzImportedImage }
  /** No program here turns this SVG into a PDF. The caller draws it to a PNG and imports that. */
  | { ok: false; needsRaster: true }
  | { ok: false; needsRaster: false; reason: string };

/** Where a name of `\includegraphics` leads. */
export type TikzGraphicLocation =
  | { status: 'found'; file: string }
  | { status: 'missing' }
  | { status: 'unsupported'; reason: string };

const sha = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

const refused = (reason: string): TikzImportResult => ({ ok: false, needsRaster: false, reason });

/** A file name TeX reads without quoting, on every system. */
export function sanitizeImageName(name: string): string {
  const base = name.replaceAll('\\', '/').split('/').pop() ?? '';
  const stem = base
    .replace(/\.[A-Za-z0-9]{1,5}$/, '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (stem === '') return 'image';
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem) ? `image-${stem}` : stem;
}

export class TikzGraphicsService {
  private readonly loaded = new Map<string, { stamp: string; asset: GraphicAsset }>();

  constructor(private readonly workspace: AcadusWorkspace) {}

  private get fs() {
    return this.workspace.platform.fs;
  }

  /** The images `names` of the document `file`, keyed by the name as given. */
  async load(
    file: string,
    names: readonly string[],
    options: { source?: string; token?: CancellationToken } = {},
  ): Promise<Record<string, GraphicAsset>> {
    const context = await this.workspace
      .get(TikzContextServiceKey)
      .contextFor(file, options.source);
    const out: Record<string, GraphicAsset> = {};
    for (const name of new Set(names)) {
      const found = await this.locateIn(context, name, options.source ?? '');
      out[name] = found.status === 'found' ? await this.asset(found.file, options.token) : found;
    }
    return out;
  }

  /** The file TeX would read for `name` in the document `file`. */
  async locate(file: string, name: string, source?: string): Promise<TikzGraphicLocation> {
    const context = await this.workspace.get(TikzContextServiceKey).contextFor(file, source);
    return await this.locateIn(context, name, source ?? '');
  }

  private prefixes(context: TikzContext, source: string): string[] {
    const all = [context.inlined, ...context.dependencies.map((d) => d.content), source].join('\n');
    return graphicsPaths(all);
  }

  /** Whether `file` is inside the project once every symbolic link on the way is followed. */
  private async inProject(file: string): Promise<boolean> {
    if (this.workspace.relativeOf(file) === undefined) return false;
    // The nearest ancestor that exists decides: a new file cannot be a link yet.
    let existing = file;
    while ((await this.fs.lstat(existing)) === undefined) {
      const parent = path.dirname(existing);
      if (parent === existing) return false;
      existing = parent;
    }
    try {
      const real = await this.fs.realpath(existing);
      const root = await this.fs.realpath(this.workspace.root);
      const relative = path.relative(root, real);
      return (
        relative === '' ||
        (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
      );
    } catch {
      return false;
    }
  }

  private async locateIn(
    context: TikzContext,
    name: string,
    source: string,
  ): Promise<TikzGraphicLocation> {
    const written = name.trim().replace(/^"(.*)"$/, '$1');
    if (written === '' || /[\0\\#]/.test(written)) {
      return {
        status: 'unsupported',
        reason: 'The file name is not plain text, so it cannot be read here.',
      };
    }
    const folders = ['', ...this.prefixes(context, source)];
    const extensions = KNOWN_EXTENSION.test(written) ? [''] : SEARCH_EXTENSIONS;
    for (const extension of extensions) {
      for (const folder of folders) {
        const candidate = path.resolve(context.rootDir, folder, written + extension);
        if ((await this.fs.stat(candidate).catch(() => undefined))?.type !== 'file') continue;
        return (await this.inProject(candidate))
          ? { status: 'found', file: candidate }
          : { status: 'unsupported', reason: 'The file is outside the project.' };
      }
    }
    return { status: 'missing' };
  }

  /** The drawable form of an image file, with the size TeX gives it. */
  private async asset(file: string, token?: CancellationToken): Promise<GraphicAsset> {
    const stat = await this.fs.stat(file).catch(() => undefined);
    if (stat?.type !== 'file') return { status: 'missing' };
    if (stat.size > MAX_IMAGE_BYTES) return { status: 'unsupported', reason: tooLarge(stat.size) };
    const sibling = file.replace(/\.[^./\\]+$/, '.svg');
    const siblingStat =
      sibling === file ? undefined : await this.fs.stat(sibling).catch(() => undefined);
    const stamp = `${stat.mtimeMs}:${stat.size}:${siblingStat?.mtimeMs ?? ''}:${siblingStat?.size ?? ''}`;
    const known = this.loaded.get(file);
    if (known?.stamp === stamp) return known.asset;

    const data = await this.fs.readFile(file);
    const kind = sniffImage(data);
    if (kind === undefined)
      return { status: 'unsupported', reason: 'This is not a PNG, JPG, PDF or EPS image.' };
    if (kind === 'svg') {
      return {
        status: 'unsupported',
        reason: 'TeX cannot include an SVG file. Add it here again to convert it to PDF.',
      };
    }
    const asset = await this.drawable(
      file,
      kind,
      data,
      siblingStat && (await this.inProject(sibling))
        ? { file: sibling, newer: siblingStat.mtimeMs >= stat.mtimeMs }
        : undefined,
      token,
    );
    // A failed conversion is tried again: the program may have been installed since.
    if (asset.status === 'resolved') this.loaded.set(file, { stamp, asset });
    return asset;
  }

  private async drawable(
    file: string,
    kind: Exclude<ImageKind, 'svg'>,
    data: Uint8Array,
    sibling: { file: string; newer: boolean } | undefined,
    token?: CancellationToken,
  ): Promise<GraphicAsset> {
    let size = naturalSize(kind, data);
    const resolved = (
      mimeType: 'image/png' | 'image/jpeg' | 'image/svg+xml',
      bytes: Uint8Array,
      found: { widthPt: number; heightPt: number },
    ): GraphicAsset => ({
      status: 'resolved',
      mimeType,
      dataBase64: Buffer.from(bytes).toString('base64'),
      widthPt: found.widthPt,
      heightPt: found.heightPt,
      revision: sha(Buffer.concat([data, bytes === data ? new Uint8Array() : bytes])).slice(0, 16),
    });

    if (kind === 'png' || kind === 'jpg') {
      return size
        ? resolved(kind === 'png' ? 'image/png' : 'image/jpeg', data, size)
        : { status: 'unsupported', reason: 'The image file is damaged.' };
    }
    let svg = sibling?.newer
      ? await this.fs.readFile(sibling.file)
      : await this.converted(file, kind, data, token);
    // An older sibling still draws the file when nothing here can convert it.
    if (!svg && sibling) svg = await this.fs.readFile(sibling.file);
    if (!svg) {
      return {
        status: 'unsupported',
        reason:
          kind === 'pdf'
            ? 'Drawing a PDF needs pdftocairo (poppler) or dvisvgm. TeX still includes it.'
            : 'Drawing an EPS file needs dvisvgm with Ghostscript. TeX still includes it.',
      };
    }
    size ??= svgSize(Buffer.from(svg).toString('utf8'));
    return size
      ? resolved('image/svg+xml', svg, size)
      : { status: 'unsupported', reason: 'The size of the image is unknown.' };
  }

  /** An SVG of a PDF or EPS file, kept in the cache folder under the hash of the file. */
  private async converted(
    file: string,
    kind: 'pdf' | 'eps',
    data: Uint8Array,
    token?: CancellationToken,
  ): Promise<Uint8Array | undefined> {
    const { env, process: runner } = this.workspace.platform;
    const cached = path.join(env.cacheDir, 'tikz', 'graphics', `${sha(data)}.svg`);
    const hit = await this.fs.readFile(cached).catch(() => undefined);
    if (hit) return hit;
    const dir = await this.fs.makeTempDir('acadus-tikz-image-');
    try {
      const out = path.join(dir, 'image.svg');
      const commands =
        kind === 'pdf'
          ? [
              ['pdftocairo', '-svg', '-f', '1', '-l', '1', file, out],
              ['dvisvgm', '--pdf', '--no-fonts', `--output=${out}`, file],
            ]
          : [['dvisvgm', '--eps', '--no-fonts', `--output=${out}`, file]];
      for (const argv of commands) {
        const result = await runner.run({ argv, cwd: dir, timeoutMs: CONVERT_TIMEOUT_MS, token });
        if (!processSucceeded(result)) continue;
        const svg = await this.fs.readFile(out).catch(() => undefined);
        if (!svg) continue;
        await this.fs.writeFileAtomic(cached, svg);
        return svg;
      }
      return undefined;
    } finally {
      await this.fs.remove(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** The folder new figures of the document go to: near the root document, inside the project. */
  async figuresFolder(file: string, source?: string): Promise<string> {
    const context = await this.workspace.get(TikzContextServiceKey).contextFor(file, source);
    return await this.figuresFolderIn(context, source ?? '');
  }

  private async figuresFolderIn(context: TikzContext, source: string): Promise<string> {
    for (const prefix of this.prefixes(context, source)) {
      const folder = path.resolve(context.rootDir, prefix);
      if (await this.inProject(folder)) return folder;
    }
    for (const name of FIGURE_FOLDERS) {
      const folder = path.join(context.rootDir, name);
      if (
        (await this.fs.stat(folder).catch(() => undefined))?.type === 'directory' &&
        (await this.inProject(folder))
      )
        return folder;
    }
    return path.join(context.rootDir, 'figures');
  }

  /**
   * Stores an image in the project's figures folder. An identical file is used again, a different one is never
   * overwritten. The type is read from the bytes: the name only suggests a name.
   */
  async importImage(
    file: string,
    image: { name: string; data: Uint8Array },
    options: { source?: string; token?: CancellationToken } = {},
  ): Promise<TikzImportResult> {
    const { data } = image;
    if (data.length > MAX_IMAGE_BYTES) return refused(tooLarge(data.length));
    const kind = sniffImage(data);
    if (kind === undefined || kind === 'eps')
      return refused('Only PNG, JPG, PDF and SVG images can be added.');
    if (kind === 'svg') {
      const external = externalReference(Buffer.from(data).toString('utf8'));
      if (external !== undefined) {
        return refused(
          `This SVG refers to something outside itself (${external.slice(0, 80)}), so it was not added.`,
        );
      }
    } else if (kind !== 'pdf' && !naturalSize(kind, data)) {
      return refused('The image file is damaged.');
    }

    const context = await this.workspace
      .get(TikzContextServiceKey)
      .contextFor(file, options.source);
    const folder = await this.figuresFolderIn(context, options.source ?? '');
    if (!(await this.inProject(folder)))
      return refused('The figures folder is outside the project.');

    let pdf: Uint8Array | undefined;
    if (kind === 'svg') {
      pdf = await this.svgToPdf(data, options.token);
      if (!pdf) return { ok: false, needsRaster: true };
    }
    const stored = await this.store(folder, sanitizeImageName(image.name), kind, data, pdf);
    if (!stored) return refused('The image could not be written. Too many files have this name.');

    const written = await this.texName(context, stored, options.source ?? '');
    return {
      ok: true,
      image: {
        path: written,
        file: stored,
        asset: await this.asset(stored, options.token),
        ...(kind === 'svg'
          ? { note: 'The SVG was converted to PDF for TeX. The SVG is kept next to it.' }
          : {}),
      },
    };
  }

  /** Writes the image (and, for SVG, its PDF) under the first free name, and returns the file TeX reads. */
  private async store(
    folder: string,
    stem: string,
    kind: ImageKind,
    data: Uint8Array,
    pdf: Uint8Array | undefined,
  ): Promise<string | undefined> {
    await this.fs.mkdir(folder);
    for (let number = 1; number <= 200; number++) {
      const name = number === 1 ? stem : `${stem}-${number}`;
      const given = path.join(folder, `${name}.${kind}`);
      const read = pdf ? path.join(folder, `${name}.pdf`) : given;
      const existing = await this.fs.lstat(given);
      if (existing) {
        if (existing.type !== 'file' || !Buffer.from(await this.fs.readFile(given)).equals(data))
          continue;
        if (pdf) {
          // The same SVG: keep its PDF, or write the one that is missing.
          if ((await this.fs.lstat(read)) === undefined && !(await this.create(read, pdf)))
            continue;
        }
        return read;
      }
      if (pdf && (await this.fs.lstat(read)) !== undefined) continue;
      // The PDF first: an SVG that is at least as new as its PDF is what gets drawn.
      if (pdf && !(await this.create(read, pdf))) continue;
      if (!(await this.create(given, data))) continue;
      return read;
    }
    return undefined;
  }

  private async create(file: string, data: Uint8Array): Promise<boolean> {
    try {
      await this.fs.createExclusive(file, data);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw error;
    }
  }

  private async svgToPdf(
    svg: Uint8Array,
    token?: CancellationToken,
  ): Promise<Uint8Array | undefined> {
    const dir = await this.fs.makeTempDir('acadus-tikz-svg-');
    try {
      const input = path.join(dir, 'image.svg');
      const out = path.join(dir, 'image.pdf');
      await this.fs.writeFile(input, svg);
      for (const argv of [
        ['rsvg-convert', '-f', 'pdf', '-o', out, input],
        ['inkscape', input, '--export-type=pdf', `--export-filename=${out}`],
        ['cairosvg', input, '-o', out],
      ]) {
        const result = await this.workspace.platform.process.run({
          argv,
          cwd: dir,
          timeoutMs: CONVERT_TIMEOUT_MS,
          token,
        });
        if (!processSucceeded(result)) continue;
        const pdf = await this.fs.readFile(out).catch(() => undefined);
        if (pdf) return pdf;
      }
      return undefined;
    } finally {
      await this.fs.remove(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** What `\includegraphics` has to say to read `file`. */
  private async texName(context: TikzContext, file: string, source: string): Promise<string> {
    const posix = (from: string): string => path.relative(from, file).split(path.sep).join('/');
    for (const prefix of this.prefixes(context, source)) {
      const short = posix(path.resolve(context.rootDir, prefix));
      if (short.startsWith('..')) continue;
      const found = await this.locateIn(context, short, source);
      if (found.status === 'found' && found.file === file) return short;
    }
    return posix(context.rootDir);
  }
}

function tooLarge(bytes: number): string {
  const mb = (n: number): string => (n / (1024 * 1024)).toFixed(0);
  return `The image is ${mb(bytes)} MB. Images up to ${mb(MAX_IMAGE_BYTES)} MB can be used.`;
}

export const TikzGraphicsServiceKey = serviceKey<TikzGraphicsService>('acadus.tikz.graphics');
