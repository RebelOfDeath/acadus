import { ProvenanceGraphServiceKey, StalenessDetectorKey } from '../../contracts/services';
import type { AcadusWorkspace } from '../../contracts/workspace';
import { bindFigure, compileManuscript } from '../../latex/ManuscriptOps';
import { resolveRelative } from '../../latex/paths';
import { bool, int, optStr, str } from '../args';
import { runSubmissionCheck } from '../../kb/SubmissionCheck';
import { submissionJson } from '../../kb/SubmissionReport';
import type { BindingInfo } from '../ProvenanceOps';
import { relativize, requireAcadusProject, resolveInProject, toolError } from '../support';
import { KnowledgeBaseError } from '../../kb/errors';
import type { ToolHandlers } from '../ToolContext';

/** Kotlin: `LogEntryInfo`. */
export interface LogEntryInfo {
  message: string;
  file: string | null;
  line: number | null;
}

/** Kotlin: `CompileReport`. The port's own report also says whether the compile timed out or was cancelled; the tool does not. */
export interface CompileReport {
  success: boolean;
  exitCode: number;
  durationMs: number;
  rootDocument: string;
  pdfPath: string | null;
  errors: LogEntryInfo[];
  warnings: LogEntryInfo[];
  warningCount: number;
  outputTail: string;
}

/**
 * `acadus_bind_figure` over {@link bindFigure} of the LaTeX area. The path is checked against the canonical
 * project folder first (a symbolic link that leaves the project is refused, parity item AGT-27), the way
 * Kotlin's `resolveInProject` does, and staleness is recomputed after the graph rebuild.
 */
export async function bindFigureTool(
  workspace: AcadusWorkspace,
  texFile: string,
  line: number,
  artifactId: string,
): Promise<BindingInfo> {
  await requireAcadusProject(workspace);
  let target = texFile;
  const artifact = workspace.get(ProvenanceGraphServiceKey).artifactDecl(artifactId);
  if (artifact?.kind === 'figure') {
    const canonical = await resolveInProject(workspace, texFile);
    // Keep the caller's spelling in messages unless a link or `..` makes the canonical path differ.
    if (resolveRelative(workspace.root, texFile.replaceAll('\\', '/')) !== canonical) {
      target = await relativize(workspace, canonical);
    }
  }
  const bound = await bindFigure(workspace, target, line, artifactId);
  await workspace.get(StalenessDetectorKey).recomputeAll();
  return {
    artifactId: bound.artifactId,
    file: bound.manuscriptPath,
    line: bound.line,
    renderedText: null,
  };
}

/** Handlers of the manuscript toolset (parity item AGT-44). Kotlin: `AcadusManuscriptToolset`. */
export const manuscriptTools: ToolHandlers = {
  acadus_compile_manuscript: (ctx) =>
    ctx.task('Acadus: compiling manuscript', async (operation): Promise<CompileReport> => {
      const report = await compileManuscript(ctx.workspace, operation);
      return {
        success: report.success,
        exitCode: report.exitCode,
        durationMs: report.durationMs,
        rootDocument: report.rootDocument,
        pdfPath: report.pdfPath,
        errors: report.errors,
        warnings: report.warnings,
        warningCount: report.warningCount,
        outputTail: report.outputTail,
      };
    }),

  acadus_submission_check: (ctx, args) =>
    ctx.task('Acadus: checking before submission', async (operation) => {
      const venue = optStr(args, 'venue');
      const texFile = optStr(args, 'texFile');
      try {
        const report = await runSubmissionCheck(
          ctx.workspace,
          {
            ...(venue !== null && venue !== undefined ? { venue } : {}),
            ...(texFile !== null && texFile !== undefined
              ? { tex: await resolveInProject(ctx.workspace, texFile) }
              : {}),
            offline: bool(args, 'offline'),
            compile: args['compile'] !== false,
          },
          operation,
        );
        return submissionJson(report);
      } catch (error) {
        if (error instanceof KnowledgeBaseError) toolError(error.message);
        throw error;
      }
    }),

  acadus_bind_figure: (ctx, args) =>
    bindFigureTool(ctx.workspace, str(args, 'texFile'), int(args, 'line'), str(args, 'artifactId')),
};
