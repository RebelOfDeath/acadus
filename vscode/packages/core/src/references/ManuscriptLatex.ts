import path from 'node:path';
import { type AcadusWorkspace, type Operation, serviceKey } from '../contracts';

/** What a compile of a manuscript found. The part of the Kotlin `LaTeXCompilationService` result that template migration reads. */
export interface ManuscriptCompileResult {
  success: boolean;
  errors: readonly { message: string }[];
}

/**
 * The part of the LaTeX engine (workstream C3) that references and template migration use: where the root
 * document is, which files it includes, a compile in another folder, and a compile of the manuscript.
 * Kotlin: `LaTeXProjectService.findRootDocument` and `resolveIncludedFiles`,
 * `LaTeXCompilationService.compile`, `LaTeXPdfSyncService.compileNow`.
 *
 * The LaTeX engine registers an implementation under {@link ManuscriptLatexKey}. Without one, the
 * services use {@link FallbackManuscriptLatex}, which can find the root document and its includes but cannot
 * compile.
 */
export interface ManuscriptLatex {
  /** The absolute path of the root document, or `undefined` when none resolves yet. */
  findRootDocument(): Promise<string | undefined>;
  /** `rootFile` and every file it includes, as absolute paths, root first. */
  resolveIncludedFiles(rootFile: string): Promise<string[]>;
  /** Compile `rootFile` (a name relative to `workDir`) in `workDir`. */
  compile?(
    rootFile: string,
    workDir: string,
    operation: Operation,
  ): Promise<ManuscriptCompileResult>;
  /** Start a compile of the project's manuscript now. */
  compileNow?(): void | Promise<void>;
}

export const ManuscriptLatexKey = serviceKey<ManuscriptLatex>('acadus.latex.manuscript');

const DOCUMENT_CLASS = /\\documentclass/;
const INPUT = /\\(?:input|include|subfile)\s*\{([^}]+)\}/g;
const IMPORT = /\\(?:import|subimport)\s*\{([^}]*)\}\s*\{([^}]+)\}/g;
const SKIPPED_DIRECTORIES = new Set(['node_modules', '.git']);
const MAX_TEX_FILES = 2000;

/**
 * A small stand-in for the LaTeX engine's root document and include lookup, used until that engine registers
 * its own: the `acadus.latex.rootDocument` setting if the file exists, else the first `.tex` file with a
 * `\documentclass`, looking in the manuscript folder first and then in the rest of the project (folders that
 * start with a dot and `node_modules` are skipped). Includes follow `\input`, `\include`, `\subfile`,
 * `\import` and `\subimport`, relative to the including file and then to the project root.
 */
export class FallbackManuscriptLatex implements ManuscriptLatex {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private async readText(file: string): Promise<string> {
    try {
      return await this.workspace.platform.documents.readText(file);
    } catch {
      return '';
    }
  }

  private async isFile(file: string): Promise<boolean> {
    return (await this.workspace.platform.fs.stat(file))?.type === 'file';
  }

  async findRootDocument(): Promise<string | undefined> {
    const { settings } = this.workspace.platform;
    const configured = settings.get('acadus.latex.rootDocument').trim();
    if (configured !== '') {
      const candidate = path.resolve(this.workspace.root, configured);
      if (await this.isFile(candidate)) return candidate;
    }
    const manuscriptRoot = settings.get('acadus.manuscript.root').trim();
    const roots = [
      ...(manuscriptRoot !== '' ? [path.resolve(this.workspace.root, manuscriptRoot)] : []),
      this.workspace.root,
    ];
    for (const root of roots) {
      for (const file of await this.texFiles(root)) {
        if (DOCUMENT_CLASS.test(await this.readText(file))) return file;
      }
    }
    return undefined;
  }

  private async texFiles(root: string): Promise<string[]> {
    const fs = this.workspace.platform.fs;
    const found: string[] = [];
    const visit = async (dir: string): Promise<void> => {
      let entries;
      try {
        entries = await fs.readDir(dir);
      } catch {
        return;
      }
      entries.sort((a, b) => (a.name < b.name ? -1 : 1));
      for (const entry of entries) {
        if (found.length >= MAX_TEX_FILES) return;
        const full = path.join(dir, entry.name);
        if (entry.type === 'directory') {
          if (!entry.name.startsWith('.') && !SKIPPED_DIRECTORIES.has(entry.name))
            await visit(full);
        } else if (entry.type === 'file' && entry.name.endsWith('.tex')) {
          found.push(full);
        }
      }
    };
    await visit(root);
    return found;
  }

  async resolveIncludedFiles(rootFile: string): Promise<string[]> {
    const result: string[] = [];
    const visited = new Set<string>();
    const collect = async (file: string): Promise<void> => {
      if (visited.has(file)) return;
      visited.add(file);
      result.push(file);
      const content = await this.readText(file);
      const parent = path.dirname(file);
      const includes: string[] = [];
      for (const match of content.matchAll(INPUT)) {
        const name = (match[1] ?? '').trim();
        includes.push(name.endsWith('.tex') ? name : `${name}.tex`);
      }
      for (const match of content.matchAll(IMPORT)) {
        const dir = (match[1] ?? '').trim();
        const raw = (match[2] ?? '').trim();
        const name = raw.endsWith('.tex') ? raw : `${raw}.tex`;
        includes.push(dir === '' ? name : `${dir}/${name}`);
      }
      for (const relative of includes) {
        for (const base of [parent, this.workspace.root]) {
          const candidate = path.resolve(base, relative);
          if (await this.isFile(candidate)) {
            await collect(candidate);
            break;
          }
        }
      }
    };
    await collect(rootFile);
    return result;
  }
}
