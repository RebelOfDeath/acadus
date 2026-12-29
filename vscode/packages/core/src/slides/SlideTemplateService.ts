import path from 'node:path';
import type { SlideEdit } from '@acadus/slides';
import {
  type AcadusWorkspace,
  type CancellationToken,
  NEVER_CANCELLED,
  serviceKey,
} from '../contracts';
import { documentStart, graphicsNames, graphicsPaths, groupEnd, stripComments } from '../tikz/tex';
import { plainSource } from './plainSource';
import { rasterizePage } from './rasterize';
import { SlideCompileServiceKey } from './SlideCompileService';
import { neededFiles, replaceTheme, themePart } from './themePart';

/** Something about templates that a person can act on. */
export class SlideTemplateError extends Error {}

export type SlideTemplateOrigin = 'built-in' | 'project' | 'personal';

/** A style file a template loads, and the TeX Live package that has it when that is known. */
export interface NeededFile {
  file: string;
  package?: string;
}

export interface SlideTemplate {
  id: string;
  name: string;
  description: string;
  origin: SlideTemplateOrigin;
  /** Absolute path of its folder. */
  folder: string;
  /** Absolute path of a picture of it. */
  previewFile?: string;
  /** What it loads that neither its folder nor this TeX installation has. Empty when that cannot be told. */
  missing: NeededFile[];
}

export interface AddTemplateRequest {
  /** Absolute path of a folder, or of a `.tex` file such as the deck that is open. */
  from: string;
  /** The text of that file, when the caller has it. */
  source?: string;
  to: 'project' | 'personal';
  name?: string;
  description?: string;
}

export interface AddedTemplate {
  template: SlideTemplate;
  /** What could not be taken along, in plain sentences. */
  notes: string[];
}

const MAIN = 'main.tex';
const INFO = 'template.json';
const PREVIEW = 'preview.png';
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const MAX_FILES = 300;
const MAX_DEPTH = 6;
const MAX_BYTES = 60 * 1024 * 1024;
const COPIED =
  /(\.(tex|sty|cls|clo|def|cfg|ldf|fd|bib|bst|bbx|cbx|lbx|png|jpe?g|pdf|eps|svg|ttf|otf|pfb|tfm|enc|map|txt|md)|^(LICENSE|LICENCE|COPYING|NOTICE)(\.\w+)?)$/i;
const FONT = /\.(ttf|otf|pfb|tfm|enc|map|fd)$/i;
const IMAGES = ['', '.pdf', '.png', '.jpg', '.jpeg', '.eps'];
/** Written beside a deck by Acadus itself. */
const OWN = new Set(['acadus.sty', 'acadus-values.sty', 'acadus-values.tex']);

interface Info {
  name?: string;
  description?: string;
  packages: NeededFile[];
}

/** A file of a template: `name` is relative to its folder, with `/`. */
interface TemplateFile {
  name: string;
  data: Uint8Array;
}

const folderName = (name: string): string =>
  name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/, '') || 'template';

/**
 * Templates for decks: those that come with Acadus, those of the project in `.acadus/slide-templates`, and the
 * person's own in `~/.acadus/slide-templates`. One is a folder with `main.tex`, and optionally `template.json`,
 * `preview.png` and the styles, images and fonts it needs. Nothing in a folder is trusted: only plain files inside
 * it are read, and links are left out.
 */
export class SlideTemplateService {
  private readonly installed = new Set<string>();

  constructor(private readonly workspace: AcadusWorkspace) {}

  private get fs() {
    return this.workspace.platform.fs;
  }

  /** The folder that holds the templates of an origin. */
  folderOf(origin: SlideTemplateOrigin): string {
    if (origin === 'built-in') return this.workspace.platform.resources.path('slide-templates');
    return origin === 'project'
      ? this.workspace.resolve('.acadus/slide-templates')
      : path.join(this.workspace.platform.env.homeDir, '.acadus', 'slide-templates');
  }

  /** All templates. One of the project hides a personal one with the same id, and that one a built-in one. */
  async list(): Promise<SlideTemplate[]> {
    const found = new Map<string, { template: SlideTemplate; needed: NeededFile[] }>();
    for (const origin of ['project', 'personal', 'built-in'] as const) {
      const folder = this.folderOf(origin);
      const entries = await this.fs.readDir(folder).catch(() => []);
      for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (entry.type !== 'directory' || !ID.test(entry.name) || found.has(entry.name)) continue;
        const read = await this.read(entry.name, origin);
        if (read) found.set(entry.name, read);
      }
    }
    const all = [...found.values()];
    const missing = await this.missing(all.flatMap((t) => t.needed));
    return all.map(({ template, needed }) => ({
      ...template,
      missing: needed.filter((n) => missing.has(n.file)),
    }));
  }

  /** The decks the built-in templates start with, also those that another template hides. */
  async builtInDecks(): Promise<string[]> {
    const folder = this.folderOf('built-in');
    const entries = await this.fs.readDir(folder).catch(() => []);
    const decks = await Promise.all(
      entries
        .filter((entry) => entry.type === 'directory')
        .map((entry) =>
          this.fs.readText(path.join(folder, entry.name, MAIN)).catch(() => undefined),
        ),
    );
    return decks.filter((deck) => deck !== undefined);
  }

  async get(id: string): Promise<SlideTemplate> {
    const templates = await this.list();
    const found = templates.find((t) => t.id === id);
    if (found) return found;
    throw new SlideTemplateError(
      `There is no template ${id}. The templates are ${templates.map((t) => t.id).join(', ')}.`,
    );
  }

  /** The picture of a template as a `data:` URL. */
  async preview(template: SlideTemplate): Promise<string | undefined> {
    if (template.previewFile === undefined) return undefined;
    const data = await this.fs.readFile(template.previewFile).catch(() => undefined);
    return data && `data:image/png;base64,${Buffer.from(data).toString('base64')}`;
  }

  private async read(
    id: string,
    origin: SlideTemplateOrigin,
  ): Promise<{ template: SlideTemplate; needed: NeededFile[] } | undefined> {
    const folder = path.join(this.folderOf(origin), id);
    const main = await this.plainFile(folder, MAIN);
    if (main === undefined) return undefined;
    const source = await this.fs.readText(main).catch(() => '');
    const info = await this.info(folder);
    const preview = await this.plainFile(folder, PREVIEW);
    const own = new Set((await this.fs.readDir(folder).catch(() => [])).map((e) => e.name));
    const known = new Map(info.packages.map((p) => [p.file, p]));
    for (const file of neededFiles(source)) if (!known.has(file)) known.set(file, { file });
    return {
      template: {
        id,
        name: info.name ?? id,
        description: info.description ?? '',
        origin,
        folder,
        ...(preview === undefined ? {} : { previewFile: preview }),
        missing: [],
      },
      needed: [...known.values()].filter((n) => !own.has(n.file) && !OWN.has(n.file)),
    };
  }

  /** The absolute path of a file of a folder, unless it is a link or not there. */
  private async plainFile(folder: string, name: string): Promise<string | undefined> {
    const file = path.join(folder, name);
    const stat = await this.fs.lstat(file).catch(() => undefined);
    return stat?.type === 'file' && stat.size <= MAX_BYTES ? file : undefined;
  }

  private async info(folder: string): Promise<Info> {
    const file = await this.plainFile(folder, INFO);
    let read: Record<string, unknown> = {};
    try {
      const parsed: unknown = file === undefined ? {} : JSON.parse(await this.fs.readText(file));
      if (typeof parsed === 'object' && parsed !== null) read = parsed as Record<string, unknown>;
    } catch {
      // A template without a readable description still works.
    }
    const text = (value: unknown, length: number): string | undefined =>
      typeof value === 'string' && value.trim() !== ''
        ? value.replace(/\s+/g, ' ').trim().slice(0, length)
        : undefined;
    const packages = (Array.isArray(read['packages']) ? read['packages'] : []).flatMap(
      (entry: unknown): NeededFile[] => {
        const given = (typeof entry === 'string' ? { file: entry } : entry) as Partial<NeededFile>;
        if (typeof given?.file !== 'string' || !/^[\w+-][\w.+-]*$/.test(given.file)) return [];
        const name = /\.\w+$/.test(given.file) ? given.file : `${given.file}.sty`;
        const from = text(given.package, 80);
        return [{ file: name, ...(from === undefined ? {} : { package: from }) }];
      },
    );
    const name = text(read['name'], 80);
    const description = text(read['description'], 400);
    return {
      ...(name === undefined ? {} : { name }),
      ...(description === undefined ? {} : { description }),
      packages,
    };
  }

  /** Which of these files TeX does not find. None when `kpsewhich` cannot be asked. */
  private async missing(needed: readonly NeededFile[]): Promise<Set<string>> {
    const asked = [...new Set(needed.map((n) => n.file))].filter((f) => !this.installed.has(f));
    if (asked.length === 0) return new Set();
    const result = await this.workspace.platform.process.run({
      argv: ['kpsewhich', ...asked],
      cwd: this.workspace.platform.resources.path('latex'),
      timeoutMs: 15_000,
    });
    if (result.startError || result.timedOut || result.exitCode === null) return new Set();
    for (const line of result.stdout.split(/\r?\n/)) {
      if (line.trim() !== '') this.installed.add(path.basename(line.trim().replaceAll('\\', '/')));
    }
    return new Set(asked.filter((file) => !this.installed.has(file)));
  }

  /** Every file of a template folder that may be copied, except the three that describe it. */
  private async filesIn(folder: string, notes: string[] = []): Promise<TemplateFile[]> {
    const files: TemplateFile[] = [];
    let bytes = 0;
    const visit = async (relative: string, depth: number): Promise<void> => {
      const entries = await this.fs.readDir(path.join(folder, relative));
      for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (entry.name.startsWith('.')) continue;
        const name = relative === '' ? entry.name : `${relative}/${entry.name}`;
        if (entry.type === 'directory') {
          if (depth < MAX_DEPTH) await visit(name, depth + 1);
          continue;
        }
        if (entry.type === 'symlink') notes.push(`${name} is a link and was left out.`);
        if (entry.type !== 'file' || !COPIED.test(entry.name) || OWN.has(name)) continue;
        if (name === INFO || name === PREVIEW) continue;
        const data = await this.fs.readFile(path.join(folder, name));
        bytes += data.length;
        if (files.length >= MAX_FILES || bytes > MAX_BYTES) {
          throw new SlideTemplateError(
            `This folder has more than ${MAX_FILES} files or ${MAX_BYTES / 1024 / 1024} MB, so it is not used as a template.`,
          );
        }
        files.push({ name, data });
      }
    };
    await visit('', 0);
    return files;
  }

  /**
   * Writes a new deck from a template, with its styles, images and fonts beside it. Nothing is overwritten: when a
   * different file is in the way, nothing at all is written.
   */
  async create(
    id: string,
    file: string,
    options: { title?: string; author?: string } = {},
  ): Promise<{ file: string; copied: string[]; warnings: string[] }> {
    const template = await this.get(id);
    const files = await this.filesIn(template.folder);
    const main = files.find((f) => f.name === MAIN);
    if (!main) throw new SlideTemplateError(`The template ${id} has no ${MAIN}.`);
    if (await this.fs.lstat(file)) {
      throw new SlideTemplateError(`${path.basename(file)} exists already.`);
    }
    let source = Buffer.from(main.data).toString('utf8');
    for (const command of ['title', 'author'] as const) {
      const text = options[command];
      if (text !== undefined) source = withArgument(source, command, text);
    }
    source = this.withValues(source, path.dirname(file));
    const beside = await this.plan(
      files.filter((f) => f !== main),
      path.dirname(file),
    );
    const copied = await this.write(beside);
    await this.fs.createExclusive(file, source);
    await this.ensureAcadusStyle(source, path.dirname(file));
    return { file, copied, warnings: warningsOf(template) };
  }

  /** `acadus.sty` looks for the values beside the document and one folder up. Any other place is written out. */
  private withValues(source: string, folder: string): string {
    const setting = this.workspace.platform.settings.get('acadus.latex.generatedValuesPath').trim();
    const values = this.workspace.resolve(setting === '' ? 'acadus-values.tex' : setting);
    const relative = path.relative(folder, values).split(path.sep).join('/');
    if (['acadus-values.tex', '../acadus-values.tex'].includes(relative)) return source;
    if (path.isAbsolute(relative) || !/^[\w./ -]+$/.test(relative)) return source;
    return source.replace(
      /^\\usepackage\{acadus\}$/m,
      (line) => `${line}\n\\InputIfFileExists{${relative}}{}{}`,
    );
  }

  private async ensureAcadusStyle(source: string, folder: string): Promise<void> {
    if (!neededFiles(source).includes('acadus.sty')) return;
    const style = await this.workspace.platform.resources.readText('latex/acadus.sty');
    await this.fs
      .createExclusive(path.join(folder, 'acadus.sty'), style)
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error;
      });
  }

  /** The files that have to be written to `folder`. One that is there with the same content is used as it is. */
  private async plan(files: readonly TemplateFile[], folder: string): Promise<TemplateFile[]> {
    const wanted: TemplateFile[] = [];
    const inTheWay: string[] = [];
    for (const file of files) {
      const target = path.join(folder, file.name);
      const existing = await this.fs.lstat(target);
      if (!existing) {
        wanted.push({ name: target, data: file.data });
        continue;
      }
      const same =
        existing.type === 'file' && Buffer.from(await this.fs.readFile(target)).equals(file.data);
      if (!same) inTheWay.push(file.name);
    }
    if (inTheWay.length > 0) {
      throw new SlideTemplateError(
        `Other files with the names ${inTheWay.join(', ')} are in this folder already. Nothing was written. Choose another folder.`,
      );
    }
    return wanted;
  }

  private async write(files: readonly TemplateFile[]): Promise<string[]> {
    for (const file of files) await this.fs.createExclusive(file.name, file.data);
    return files.map((f) => f.name);
  }

  /**
   * The edit that gives a deck the look of a template: its theme part is replaced and nothing else. The styles
   * and images the theme needs are copied beside the deck, unless `dryRun` is set.
   */
  async apply(
    id: string,
    deck: { file: string; source: string },
    options: { dryRun?: boolean } = {},
  ): Promise<{ edit: SlideEdit; copied: string[]; warnings: string[] }> {
    if (documentStart(deck.source) < 0) {
      throw new SlideTemplateError(
        'This file has no preamble of its own. Apply the template to the file that inputs it.',
      );
    }
    const template = await this.get(id);
    const main = await this.fs.readText(path.join(template.folder, MAIN));
    const theme = themePart(main);
    if (theme.trim() === '') {
      throw new SlideTemplateError(
        `The template ${id} sets no theme, so there is nothing to apply.`,
      );
    }
    const files = (await this.filesIn(template.folder)).filter(
      (f) => f.name !== MAIN && !/\.(tex|bib|txt|md)$/i.test(f.name),
    );
    const wanted = await this.plan(files, path.dirname(deck.file));
    const edit = replaceTheme(deck.source, theme);
    const copied = options.dryRun ? wanted.map((f) => f.name) : await this.write(wanted);
    return { edit, copied, warnings: warningsOf(template) };
  }

  /** Adds a template from a folder or from one `.tex` file with what it needs. An existing one is never replaced. */
  async add(
    request: AddTemplateRequest,
    token: CancellationToken = NEVER_CANCELLED,
  ): Promise<AddedTemplate> {
    const notes: string[] = [];
    const stat = await this.fs.stat(request.from);
    if (!stat) throw new SlideTemplateError(`${request.from} does not exist.`);
    const fromFolder = stat.type === 'directory';
    const folder = fromFolder ? request.from : path.dirname(request.from);
    let files: TemplateFile[];
    let main: string;
    if (fromFolder) {
      files = await this.filesIn(folder, notes);
      main = mainOf(files);
      files = files.filter((f) => f.name !== main && (f.name !== MAIN || main === MAIN));
    } else {
      main = path.basename(request.from);
      const source = request.source ?? (await this.fs.readText(request.from));
      files = await this.neededBy(source, folder, main, notes);
    }
    const source = request.source ?? (await this.fs.readText(path.join(folder, main)));
    if (!/\\documentclass/.test(stripComments(source)) || documentStart(source) < 0) {
      throw new SlideTemplateError(
        `${main} is not a whole document: it needs \\documentclass and \\begin{document}.`,
      );
    }
    const info: Info = fromFolder ? await this.info(folder) : { packages: [] };
    const name =
      request.name?.trim() ||
      info.name ||
      path.basename(fromFolder ? request.from : request.from.replace(/\.\w+$/, ''));
    const description = request.description?.trim() || info.description || '';

    const target = await this.freeFolder(this.folderOf(request.to), folderName(name));
    const written: TemplateFile[] = [
      { name: MAIN, data: Buffer.from(source) },
      {
        name: INFO,
        data: Buffer.from(
          `${JSON.stringify({ name, description, packages: info.packages }, null, 2)}\n`,
        ),
      },
      ...files,
    ];
    const preview = fromFolder ? await this.plainFile(folder, PREVIEW) : undefined;
    if (preview !== undefined) {
      written.push({ name: PREVIEW, data: await this.fs.readFile(preview) });
    }
    await this.write(written.map((f) => ({ ...f, name: path.join(target, f.name) })));
    if (preview === undefined) await this.draw(target, source, token);
    return { template: await this.get(path.basename(target)), notes };
  }

  private async freeFolder(parent: string, id: string): Promise<string> {
    for (let number = 1; number < 1000; number++) {
      const folder = path.join(parent, number === 1 ? id : `${id}-${number}`);
      // Also not one of another origin, which would be hidden or would hide this one.
      const taken = await Promise.all(
        (['project', 'personal', 'built-in'] as const).map((origin) =>
          this.fs.lstat(path.join(this.folderOf(origin), path.basename(folder))),
        ),
      );
      if (taken.every((t) => t === undefined)) return folder;
    }
    throw new SlideTemplateError('Too many templates have this name.');
  }

  /** The first page as the template's picture. A template that does not compile here goes without. */
  private async draw(folder: string, source: string, token: CancellationToken): Promise<void> {
    const compiled = await this.workspace.get(SlideCompileServiceKey).compile(
      {
        file: path.join(folder, MAIN),
        source,
        marked: plainSource(source),
        scope: 'layer',
      },
      token,
    );
    if (!compiled.ok) return;
    try {
      const png = await rasterizePage(
        this.workspace,
        compiled.pdf,
        { page: 0, widthPx: 480 },
        token,
      );
      await this.fs.writeFileAtomic(path.join(folder, PREVIEW), png);
    } catch {
      // Without a program that draws PDF pages there is no picture.
    }
  }

  /** What a document needs from its own folder: styles, inputs, images and fonts, followed through each file. */
  private async neededBy(
    source: string,
    folder: string,
    main: string,
    notes: string[],
  ): Promise<TemplateFile[]> {
    const files = new Map<string, TemplateFile>();
    let bytes = 0;
    const take = async (name: string): Promise<TemplateFile | undefined> => {
      const absolute = path.resolve(folder, name);
      const relative = path.relative(folder, absolute).split(path.sep).join('/');
      if (relative === '' || relative === main || files.has(relative) || OWN.has(relative))
        return undefined;
      const existing = await this.fs.lstat(absolute).catch(() => undefined);
      if (!existing || existing.type === 'directory') return undefined;
      if (relative.startsWith('../') || path.isAbsolute(relative) || existing.type !== 'file') {
        const note = `${name} is outside the folder of the deck or a link, so it was not copied.`;
        if (!notes.includes(note)) notes.push(note);
        return undefined;
      }
      if (!COPIED.test(path.basename(relative))) return undefined;
      const data = await this.fs.readFile(absolute);
      bytes += data.length;
      if (files.size >= MAX_FILES || bytes > MAX_BYTES) {
        throw new SlideTemplateError('The files this deck needs are too large for a template.');
      }
      const file = { name: relative, data };
      files.set(relative, file);
      return file;
    };
    const follow = async (text: string, depth: number): Promise<void> => {
      const code = stripComments(text);
      const names: string[] = neededFiles(`${code}`);
      for (const match of code.matchAll(/\\(?:input|include|InputIfFileExists)\s*\{([^{}]+)\}/g)) {
        const name = (match[1] as string).trim();
        names.push(name, `${name}.tex`);
      }
      for (const match of code.matchAll(
        /\\(?:bibliography|addbibresource)\s*(?:\[[^\]]*\])?\{([^{}]+)\}/g,
      )) {
        for (const name of (match[1] as string).split(','))
          names.push(name.trim(), `${name.trim()}.bib`);
      }
      const images = [
        ...graphicsNames(code),
        ...[
          ...code.matchAll(/\\pgfdeclareimage\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}\s*\{([^{}]+)\}/g),
        ].map((m) => (m[1] as string).trim()),
      ];
      const folders = ['', ...graphicsPaths(`${source}\n${code}`)];
      for (const image of images) {
        for (const prefix of folders) for (const e of IMAGES) names.push(`${prefix}${image}${e}`);
      }
      for (const name of names) {
        if (/[\0\\#]/.test(name)) continue;
        const file = await take(name);
        if (file && depth < MAX_DEPTH && /\.(tex|sty|cls|def|cfg)$/i.test(file.name)) {
          await follow(Buffer.from(file.data).toString('utf8'), depth + 1);
        }
      }
    };
    await follow(source, 0);
    // Font files are named in too many ways to follow.
    const beside = await this.fs.readDir(folder);
    const places = beside.filter((e) => e.type === 'directory' && /^fonts?$/i.test(e.name));
    for (const place of ['', ...places.map((e) => `${e.name}/`)]) {
      for (const entry of place === '' ? beside : await this.fs.readDir(path.join(folder, place))) {
        if (entry.type === 'file' && FONT.test(entry.name)) await take(`${place}${entry.name}`);
      }
    }
    return [...files.values()];
  }
}

function mainOf(files: readonly TemplateFile[]): string {
  if (files.some((f) => f.name === MAIN)) return MAIN;
  const whole = files.filter(
    (f) =>
      /^[^/]+\.tex$/i.test(f.name) &&
      /\\documentclass/.test(stripComments(Buffer.from(f.data).toString('utf8'))),
  );
  if (whole.length === 1) return (whole[0] as TemplateFile).name;
  throw new SlideTemplateError(
    whole.length === 0
      ? 'This folder has no .tex file with \\documentclass.'
      : `This folder has several documents (${whole.map((f) => f.name).join(', ')}). Name the one to use main.tex, or add that file by itself.`,
  );
}

function warningsOf(template: SlideTemplate): string[] {
  return template.missing.map(
    (n) =>
      `The template needs ${n.file}, which this TeX installation does not have.${n.package === undefined ? '' : ` It is in the package ${n.package}.`}`,
  );
}

/** `source` with the argument of `\title` or `\author` replaced by LaTeX text. */
function withArgument(source: string, command: 'title' | 'author', text: string): string {
  if (groupEnd(`{${text}}`, 0) !== text.length + 2) {
    throw new SlideTemplateError(`The ${command} has unbalanced braces.`);
  }
  const found = new RegExp(`^\\\\${command}\\s*(?:\\[[^\\]]*\\])?\\s*(?=\\{)`, 'm').exec(source);
  if (!found) return source;
  const open = found.index + found[0].length;
  const end = groupEnd(source, open);
  if (end === undefined) return source;
  return `${source.slice(0, found.index)}\\${command}{${text}}${source.slice(end)}`;
}

export const SlideTemplateServiceKey = serviceKey<SlideTemplateService>('acadus.slides.templates');
