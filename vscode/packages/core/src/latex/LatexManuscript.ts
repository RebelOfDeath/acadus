import type { AcadusWorkspace, Operation } from '../contracts';
import { type ManuscriptCompileResult, type ManuscriptLatex } from '../references/ManuscriptLatex';
import { compileErrors, compileSucceeded } from './CompilationResult';
import { LaTeXCompilationServiceKey } from './LaTeXCompilationService';
import { LaTeXPdfSyncServiceKey } from './LaTeXPdfSyncService';
import { LaTeXProjectServiceKey } from './LaTeXProjectService';

/**
 * The LaTeX engine as the references and migration workstreams see it (the `ManuscriptLatex` seam of
 * `references/ManuscriptLatex.ts`): root document, include closure, a compile in any folder, and a compile
 * of the manuscript now. Registered under `ManuscriptLatexKey`, so template migration can compile and the
 * `.bib` lookup uses the same root document as a compile.
 */
export class LatexManuscript implements ManuscriptLatex {
  constructor(private readonly workspace: AcadusWorkspace) {}

  findRootDocument(): Promise<string | undefined> {
    return this.workspace.get(LaTeXProjectServiceKey).findRootDocument();
  }

  resolveIncludedFiles(rootFile: string): Promise<string[]> {
    return this.workspace.get(LaTeXProjectServiceKey).resolveIncludedFiles(rootFile);
  }

  /** Compile `rootFile` (a name relative to `workDir`) in `workDir`, without recording the compile state. */
  async compile(
    rootFile: string,
    workDir: string,
    operation: Operation,
  ): Promise<ManuscriptCompileResult> {
    const result = await this.workspace
      .get(LaTeXCompilationServiceKey)
      .compileFile(rootFile, workDir, operation);
    return {
      success: compileSucceeded(result),
      errors: compileErrors(result).map((entry) => ({ message: entry.message })),
    };
  }

  /**
   * Start a compile of the project's manuscript under a progress display and return at once, as the
   * plugin's `compileNow` queues a background task. Does nothing while a compile is running.
   */
  compileNow(): void {
    void this.workspace
      .get(LaTeXPdfSyncServiceKey)
      .compileInBackground()
      .catch((error: unknown) => {
        this.workspace.platform.log.warn(
          `Compile after migration failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
  }
}
