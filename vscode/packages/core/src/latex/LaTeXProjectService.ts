import path from 'node:path';
import { type AcadusWorkspace, serviceKey } from '../contracts';
import { resolveRelative } from './paths';
import { TexFilesKey } from './TexFiles';

const TEX_ROOT_MAGIC = /%\s*!TEX\s+root\s*=\s*(.+)/i;
const DOCUMENT_CLASS = /\\documentclass/;
/** A deck of slides: a document of its own beside the manuscript, for example `slides/talk.tex`. */
const DECK_CLASS = /^[^%\n]*\\documentclass\s*(?:\[[^\]]*\])?\s*\{beamer\}/m;
/** `\input{p}`, `\include{p}` and `\subfile{p}`. */
const INPUT_PATTERN = /\\(?:input|include|subfile)\s*\{([^}]+)\}/g;
/** `\import{dir}{file}` and `\subimport{dir}{file}`. */
const IMPORT_PATTERN = /\\(?:import|subimport)\s*\{([^}]*)\}\s*\{([^}]+)\}/g;

/** Where the text of a manuscript file comes from. */
export interface SourceOptions {
  /** Read bytes from disk (what a compile sees) instead of the editor's text. Default false. */
  fromDisk?: boolean;
}

/**
 * Finds the manuscript's root document and the files it includes. Kotlin: `LaTeXProjectService`.
 * Paths are absolute and native.
 */
export class LaTeXProjectService {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get texFiles() {
    return this.workspace.get(TexFilesKey);
  }

  private async read(file: string, options: SourceOptions = {}): Promise<string> {
    const { documents, fs } = this.workspace.platform;
    try {
      return options.fromDisk ? await fs.readText(file) : await documents.readText(file);
    } catch {
      return '';
    }
  }

  private async isFile(file: string | undefined): Promise<boolean> {
    if (file === undefined) return false;
    return (await this.workspace.platform.fs.stat(file).catch(() => undefined))?.type === 'file';
  }

  private async exists(file: string | undefined): Promise<boolean> {
    if (file === undefined) return false;
    return (await this.workspace.platform.fs.stat(file).catch(() => undefined)) !== undefined;
  }

  /**
   * `rootPath` read from `parent`, else from the project root: the first of the two that exists. As in
   * the IDE, a path that exists relative to `parent` is final even when it is not a file.
   */
  private async findRelative(parent: string, rootPath: string): Promise<string | undefined> {
    const fromParent = resolveRelative(parent, rootPath);
    if (await this.exists(fromParent)) return fromParent;
    const fromRoot = resolveRelative(this.workspace.root, rootPath);
    return (await this.exists(fromRoot)) ? fromRoot : undefined;
  }

  /**
   * The manuscript's root document, which compiles, citation checks and the `.bib` lookup use. An explicit
   * root document setting wins, since it exists for projects where detection picks the wrong file; then a
   * `% !TEX root` magic comment, then the first file with `\documentclass`. A Beamer deck counts only when
   * there is nothing else, so that a talk beside the paper does not take its place.
   */
  async findRootDocument(): Promise<string | undefined> {
    const configured = await this.configuredRootDocument();
    if (configured !== undefined) return configured;
    const fromMagic = await this.findByMagicComment();
    if (fromMagic !== undefined && !(await this.isDeck(fromMagic))) return fromMagic;
    const fromClass = await this.findByDocumentClass();
    return fromMagic !== undefined && (fromClass === undefined || (await this.isDeck(fromClass)))
      ? fromMagic
      : fromClass;
  }

  /** Whether a file is a Beamer deck with a preamble of its own. */
  async isDeck(file: string): Promise<boolean> {
    return DECK_CLASS.test(await this.read(file));
  }

  async isLaTeXProject(): Promise<boolean> {
    return (await this.texFiles.all()).length > 0;
  }

  /**
   * The root document of the PDF a `.tex` file belongs to. In order: the file's own `% !TEX root` comment
   * when its target exists; the file itself when it is a Beamer deck; the configured root document; the first file with `\documentclass` whose
   * include closure contains the file; the file itself when it has `\documentclass`; else `undefined`.
   */
  async resolveRootFor(file: string): Promise<string | undefined> {
    const content = await this.read(file);

    const magic = TEX_ROOT_MAGIC.exec(content);
    if (magic) {
      const resolved = await this.findRelative(path.dirname(file), (magic[1] as string).trim());
      if (resolved !== undefined && (await this.isFile(resolved))) return resolved;
    }
    if (DECK_CLASS.test(content)) return file;

    const configured = await this.configuredRootDocument();
    if (configured !== undefined) return configured;

    for (const rootFile of await this.findAllRootFiles()) {
      if (rootFile === file) continue;
      const closure = await this.resolveIncludedFiles(rootFile);
      if (closure.includes(file)) return rootFile;
    }

    return DOCUMENT_CLASS.test(content) ? file : undefined;
  }

  /** The root document set in the settings, when it is set and the file exists. */
  async configuredRootDocument(): Promise<string | undefined> {
    const setting = this.workspace.platform.settings.get('acadus.latex.rootDocument').trim();
    if (setting.length === 0) return undefined;
    const resolved = resolveRelative(this.workspace.root, setting);
    return resolved !== undefined && (await this.isFile(resolved)) ? resolved : undefined;
  }

  private async findAllRootFiles(): Promise<string[]> {
    const roots: string[] = [];
    for (const file of await this.texFiles.all()) {
      if (DOCUMENT_CLASS.test(await this.read(file))) roots.push(file);
    }
    return roots;
  }

  /**
   * `rootFile` and every file it includes, in the order the includes appear (all `\input`, `\include` and
   * `\subfile` of a file first, then its `\import` and `\subimport`), each file once. Each path resolves
   * against the including file's folder, then the project root; folders and missing files are ignored.
   * The order is the order of the compile-inputs hash, which the PyCharm plugin computes the same way.
   */
  async resolveIncludedFiles(rootFile: string, options: SourceOptions = {}): Promise<string[]> {
    const result: string[] = [];
    const visited = new Set<string>();
    await this.collectIncludes(rootFile, result, visited, options);
    return result;
  }

  private async collectIncludes(
    file: string,
    result: string[],
    visited: Set<string>,
    options: SourceOptions,
  ): Promise<void> {
    if (visited.has(file)) return;
    visited.add(file);
    result.push(file);

    let content: string;
    try {
      const { documents, fs } = this.workspace.platform;
      content = options.fromDisk ? await fs.readText(file) : await documents.readText(file);
    } catch {
      return;
    }
    const parent = path.dirname(file);

    for (const match of content.matchAll(INPUT_PATTERN)) {
      let included = (match[1] as string).trim();
      if (!included.endsWith('.tex')) included += '.tex';
      const resolved = await this.findRelative(parent, included);
      if (resolved !== undefined && (await this.isFile(resolved))) {
        await this.collectIncludes(resolved, result, visited, options);
      }
    }

    for (const match of content.matchAll(IMPORT_PATTERN)) {
      const dir = (match[1] as string).trim();
      let name = (match[2] as string).trim();
      if (!name.endsWith('.tex')) name += '.tex';
      const resolved = await this.findRelative(parent, dir.length === 0 ? name : `${dir}/${name}`);
      if (resolved !== undefined && (await this.isFile(resolved))) {
        await this.collectIncludes(resolved, result, visited, options);
      }
    }
  }

  /**
   * The first file with a `% !TEX root` comment decides: its target, read from the file's folder then
   * the project root. When that target cannot be resolved the step finds nothing; later files are not
   * consulted.
   */
  private async findByMagicComment(): Promise<string | undefined> {
    for (const file of await this.texFiles.all()) {
      const match = TEX_ROOT_MAGIC.exec(await this.read(file));
      if (!match) continue;
      const resolved = await this.findRelative(path.dirname(file), (match[1] as string).trim());
      return resolved !== undefined && (await this.isFile(resolved)) ? resolved : undefined;
    }
    return undefined;
  }

  private async findByDocumentClass(): Promise<string | undefined> {
    let deck: string | undefined;
    for (const file of await this.texFiles.all()) {
      const content = await this.read(file);
      if (!DOCUMENT_CLASS.test(content)) continue;
      if (!DECK_CLASS.test(content)) return file;
      deck ??= file;
    }
    return deck;
  }
}

export const LaTeXProjectServiceKey = serviceKey<LaTeXProjectService>('acadus.latex.project');
