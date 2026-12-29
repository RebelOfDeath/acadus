import {
  type AcadusWorkspace,
  NO_OPERATION,
  type Operation,
  ProvenanceGraphServiceKey,
  ToolError,
} from '../contracts';
import {
  compileErrors,
  compileSucceeded,
  compileWarnings,
  type CompilationResult,
} from './CompilationResult';
import type { LaTeXLogEntry } from './LaTeXLogParser';
import { LaTeXPdfSyncServiceKey } from './LaTeXPdfSyncService';
import { LaTeXProjectServiceKey } from './LaTeXProjectService';
import { extensionOf, resolveRelative } from './paths';

/** One error or warning of a compile, as the agent tool reports it. Kotlin: `LogEntryInfo`. */
export interface LogEntryInfo {
  message: string;
  /** Project-relative path with `/`, when the log names one. */
  file: string | null;
  line: number | null;
}

/** What `acadus_compile_manuscript` reports. Kotlin: `CompileReport`. */
export interface CompileReport {
  success: boolean;
  exitCode: number;
  durationMs: number;
  /** Project-relative path of the root document. */
  rootDocument: string;
  /** Project-relative path of the PDF, or `null` when there is none. */
  pdfPath: string | null;
  errors: LogEntryInfo[];
  /** At most 30. */
  warnings: LogEntryInfo[];
  warningCount: number;
  /** The last 3000 characters of the output, only when the compile failed and no error explains it. */
  outputTail: string;
  /** The compile hit the time limit. */
  timedOut: boolean;
  /** The caller cancelled the compile. */
  cancelled: boolean;
}

const MAX_WARNINGS = 30;
const OUTPUT_TAIL = 3000;

function relativeFileOf(workspace: AcadusWorkspace, absolute: string): string {
  return workspace.relativeOf(absolute) ?? absolute;
}

/** The entries with the file the structured diagnostics found for them (same message and line). */
function withFiles(
  workspace: AcadusWorkspace,
  result: CompilationResult,
  entries: LaTeXLogEntry[],
): LogEntryInfo[] {
  return entries.map((entry) => {
    const found = result.diagnostics?.find(
      (d) => d.message === entry.message && d.line === entry.line,
    );
    return {
      message: entry.message,
      file: entry.file ?? (found ? relativeFileOf(workspace, found.file) : null),
      line: entry.line ?? null,
    };
  });
}

/**
 * Compile the manuscript and wait for the result, as `acadus_compile_manuscript` does: the compile is
 * recorded (so the PDF counts as current afterwards) and a second compile at the same time is refused.
 * Failures are {@link ToolError}s with the Kotlin texts. Kotlin: `ManuscriptOps.compile`.
 */
export async function compileManuscript(
  workspace: AcadusWorkspace,
  operation: Operation = NO_OPERATION,
): Promise<CompileReport> {
  const root = await workspace.get(LaTeXProjectServiceKey).findRootDocument();
  if (root === undefined) {
    throw new ToolError(
      "No LaTeX root document found (a .tex file with \\documentclass, or a '% !TEX root=' comment).",
    );
  }
  const sync = workspace.get(LaTeXPdfSyncServiceKey);
  const run = await sync.compile(operation);
  if (run.busy) {
    throw new ToolError(
      'A compile is already running; call acadus_compile_manuscript again once it finishes.',
    );
  }
  const { result } = run;
  const success = compileSucceeded(result);
  const errors = compileErrors(result);
  return {
    success,
    exitCode: result.exitCode,
    durationMs: result.durationMs,
    rootDocument: relativeFileOf(workspace, root),
    pdfPath: (await sync.findPdfPath()) ?? null,
    errors: withFiles(workspace, result, errors),
    warnings: withFiles(workspace, result, compileWarnings(result).slice(0, MAX_WARNINGS)),
    warningCount: compileWarnings(result).length,
    outputTail:
      !success && errors.length === 0
        ? `${result.stdout}\n${result.stderr}`.slice(-OUTPUT_TAIL)
        : '',
    timedOut: result.timedOut === true,
    cancelled: result.cancelled === true,
  };
}

const INCLUDEGRAPHICS = /\\includegraphics(?:<[^<>]*>)?(\[.*?])?\{.*?}/;
const FIGURE_COMMENT = /%\s*acadus:figure\s+id=/;

/** Where `bindFigure` put the comment. */
export interface BoundFigure {
  artifactId: string;
  /** Project-relative path of the `.tex` file. */
  manuscriptPath: string;
  /** The 1-based line of the `\includegraphics`, as the caller gave it. */
  line: number;
}

/**
 * Insert `% acadus:figure id=<id>` above an `\includegraphics` line, with the line's indentation, as one
 * undoable edit through `Documents`, then save and rebuild the graph. Failures are {@link ToolError}s with
 * the Kotlin texts: an unknown or value artifact, a file that is not an existing `.tex` file, a line outside
 * the file, a line without `\includegraphics`, and a line already bound. Kotlin: `ManuscriptOps.bindFigure`
 * (the editor action `Bind as Figure` inserts at column 0 without these checks and is the editor's).
 */
export async function bindFigure(
  workspace: AcadusWorkspace,
  texFile: string,
  line: number,
  artifactId: string,
): Promise<BoundFigure> {
  const graph = workspace.get(ProvenanceGraphServiceKey);
  const artifact = graph.artifactDecl(artifactId);
  if (!artifact) {
    throw new ToolError(
      `Unknown artifact '${artifactId}'. acadus_list_artifacts lists the declared artifacts.`,
    );
  }
  if (artifact.kind !== 'figure') {
    throw new ToolError(
      `'${artifactId}' is a value artifact; bind it by writing \\acadusvalue{${artifactId}} in the text.`,
    );
  }

  const { fs, documents } = workspace.platform;
  const absolute = resolveRelative(workspace.root, texFile.replaceAll('\\', '/'));
  const stat = absolute === undefined ? undefined : await fs.stat(absolute).catch(() => undefined);
  if (
    absolute === undefined ||
    workspace.relativeOf(absolute) === undefined ||
    stat?.type !== 'file' ||
    extensionOf(absolute) !== 'tex'
  ) {
    throw new ToolError(`'${texFile}' is not an existing .tex file.`);
  }

  const text = await documents.readText(absolute);
  const lines = text.split('\n');
  const index = line - 1;
  if (!Number.isInteger(line) || index < 0 || index >= lines.length) {
    throw new ToolError(`Line ${line} is outside '${texFile}' (1 to ${lines.length}).`);
  }
  const lineText = lines[index] as string;
  if (!INCLUDEGRAPHICS.test(lineText)) {
    throw new ToolError(`Line ${line} of '${texFile}' has no \\includegraphics to bind.`);
  }
  if (index > 0) {
    const previous = lines[index - 1] as string;
    if (FIGURE_COMMENT.test(previous)) {
      throw new ToolError(`Line ${line} of '${texFile}' is already bound: ${previous}`);
    }
  }
  const indent = /^[ \t]*/.exec(lineText)?.[0] ?? '';
  const offset = lines.slice(0, index).reduce((sum, l) => sum + l.length + 1, 0);
  const applied = await documents.applyEdits(
    absolute,
    [{ start: offset, end: offset, newText: `${indent}% acadus:figure id=${artifactId}\n` }],
    { label: 'Acadus: Bind Figure', save: true, expectedText: text },
  );
  if (!applied) throw new ToolError(`'${texFile}' changed while binding; try again.`);

  await graph.rebuild();
  return { artifactId, manuscriptPath: relativeFileOf(workspace, absolute), line };
}
