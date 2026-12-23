import path from 'node:path';
import { type AcadusWorkspace, serviceKey } from '../contracts';
import { LaTeXProjectServiceKey } from '../latex/LaTeXProjectService';
import { TexFilesKey } from '../latex/TexFiles';
import { type PaperWidth, paperWidths } from './paperWidths';
import { collectDefinitions, documentStart, hasOwnPreamble, stripComments } from './tex';
import { readValues, referencedValues, valueDefinitions } from './values';

/** A local file that a preamble reads. */
export interface PreambleFile {
  readonly file: string;
  readonly content: string;
}

/** What TeX has read before a picture of one document. */
export interface TikzContext {
  /**
   * Text for the diagram engine: the root document's preamble, with the definitions of the files it inputs and
   * of its local packages written out. Without the preamble when the document has its own. A document that
   * uses `\acadusvalue` gets its definition here, with the current values.
   */
  readonly context: string;
  /** The same written out preamble, also for a document with its own. */
  readonly inlined: string;
  /** The preamble TeX compiles with, up to `\begin{document}`. Empty when there is no document at all. */
  readonly preamble: string;
  /** The preamble is the document's own, so its line numbers are the document's. */
  readonly ownPreamble: boolean;
  /** The file whose preamble this is. */
  readonly rootFile?: string;
  /** The folder TeX runs in: relative names are read from here. */
  readonly rootDir: string;
  readonly dependencies: readonly PreambleFile[];
  readonly paperWidths: PaperWidth[];
}

const INPUT = /\\(?:input|include)\s*\{([^{}]+)\}/g;
const PACKAGE = /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g;
const MAX_DEPTH = 8;

export class TikzContextService {
  constructor(private readonly workspace: AcadusWorkspace) {}

  /**
   * The context of `file` (absolute). `source` is its current text when the caller already has it, else it is
   * read through the documents seam, so unsaved changes of the preamble and of the picture both count.
   */
  async contextFor(file: string, source?: string): Promise<TikzContext> {
    const text = source ?? (await this.read(file)) ?? '';
    const ownPreamble = hasOwnPreamble(text);
    const rootFile = ownPreamble ? file : await this.rootOf(file);
    let rootText = '';
    if (ownPreamble) rootText = text;
    else if (rootFile !== undefined) rootText = (await this.read(rootFile)) ?? '';
    const rootDir = path.dirname(rootFile ?? file);
    const start = documentStart(rootText);
    const preamble = start < 0 ? '' : rootText.slice(0, start).replace(/[ \t]+$/, '');

    const dependencies: PreambleFile[] = [];
    const inlined = await this.inline(preamble, rootDir, dependencies, new Set([file]), 0);
    let context = ownPreamble ? '' : inlined;
    const ids = referencedValues(`${inlined}\n${text}`);
    if (ids.length > 0) {
      const { values } = await readValues(this.workspace, rootDir);
      context = `${context.trimEnd()}\n${valueDefinitions(ids, values)}\n`.replace(/^\n/, '');
    }
    return {
      context,
      inlined,
      preamble,
      ownPreamble,
      ...(rootFile === undefined ? {} : { rootFile }),
      rootDir,
      dependencies,
      // Widths come from the preamble as written and from what it inputs.
      paperWidths: paperWidths(inlined),
    };
  }

  private async read(file: string): Promise<string | undefined> {
    return await this.workspace.platform.documents.readText(file).catch(() => undefined);
  }

  /** The document that a file without a preamble is part of. */
  private async rootOf(file: string): Promise<string | undefined> {
    const project = this.workspace.get(LaTeXProjectServiceKey);
    const found = await project.resolveRootFor(file);
    if (found !== undefined && found !== file) return found;
    // A `.tikz` file is input by its own name, which the include closure does not follow: look for the name.
    const name = path.basename(file).replace(/\.(tex|tikz)$/i, '');
    const roots: string[] = [];
    for (const candidate of await this.workspace.get(TexFilesKey).all()) {
      if (/\\documentclass/.test(stripComments((await this.read(candidate)) ?? '')))
        roots.push(candidate);
    }
    if (roots.length > 1) {
      const mention = new RegExp(`[{/]${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.\\w+)?\\}`);
      for (const root of roots) {
        for (const included of await project.resolveIncludedFiles(root)) {
          if (mention.test(stripComments((await this.read(included)) ?? ''))) return root;
        }
      }
    }
    const root = await project.findRootDocument();
    return root === file ? undefined : root;
  }

  /** A file of the project that TeX would find under `name`, read from the folder TeX runs in. */
  private async local(
    rootDir: string,
    name: string,
    extensions: readonly string[],
  ): Promise<PreambleFile | undefined> {
    for (const extension of extensions) {
      const file = path.resolve(rootDir, name + extension);
      if (this.workspace.relativeOf(file) === undefined) continue;
      const stat = await this.workspace.platform.fs.stat(file).catch(() => undefined);
      if (stat?.type !== 'file') continue;
      const content = await this.read(file);
      if (content !== undefined) return { file, content };
    }
    return undefined;
  }

  /**
   * `text` with each `\input` of a file that defines something replaced by that file, and the definitions of
   * each local package added after it.
   */
  private async inline(
    text: string,
    rootDir: string,
    dependencies: PreambleFile[],
    visited: Set<string>,
    depth: number,
  ): Promise<string> {
    if (depth > MAX_DEPTH) return text;
    const code = stripComments(text);
    const inputs = new Map<string, string>();
    for (const match of code.matchAll(INPUT)) {
      const name = (match[1] as string).trim();
      const found = await this.local(rootDir, name, /\.\w+$/.test(name) ? [''] : ['.tex', '']);
      if (!found || visited.has(found.file)) continue;
      visited.add(found.file);
      dependencies.push(found);
      const inner = await this.inline(found.content, rootDir, dependencies, visited, depth + 1);
      if (collectDefinitions(inner).length > 0) inputs.set(match[0], inner);
    }
    const packages: string[] = [];
    for (const match of code.matchAll(PACKAGE)) {
      for (const name of (match[1] as string).split(',')) {
        const found = await this.local(rootDir, name.trim(), ['.sty']);
        if (!found || visited.has(found.file)) continue;
        visited.add(found.file);
        dependencies.push(found);
        const inner = await this.inline(found.content, rootDir, dependencies, visited, depth + 1);
        const definitions = collectDefinitions(inner).map((d) => d.text);
        const loads = [...stripComments(inner).matchAll(PACKAGE)].map((m) => m[0]);
        if (definitions.length > 0) packages.push(...loads, ...definitions);
      }
    }
    // Comments are matched too, so that the first mention, which may be one, is left alone.
    let out = text.replace(
      new RegExp(`(?<!\\\\)%.*|${INPUT.source}`, 'g'),
      (written) => inputs.get(written)?.trimEnd() ?? written,
    );
    if (packages.length > 0)
      out = `${out.trimEnd()}\n\\makeatletter\n${packages.join('\n')}\n\\makeatother\n`;
    return out;
  }
}

export const TikzContextServiceKey = serviceKey<TikzContextService>('acadus.tikz.context');
