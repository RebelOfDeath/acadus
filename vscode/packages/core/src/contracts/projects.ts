import type { AcadusWorkspace } from './workspace';
import { ToolError } from './errors';

/** A project could not be chosen. The message tells the caller what to pass. */
export class ProjectResolutionError extends ToolError {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectResolutionError';
  }
}

function describe(workspaces: readonly AcadusWorkspace[]): string {
  return workspaces.map((w) => `${w.name} (${w.root})`).join(', ');
}

/**
 * The workspaces that contain `absolute`, deepest root first. A folder inside another workspace folder is a
 * workspace of its own, and a path in it belongs to the inner one.
 */
function containing(workspaces: readonly AcadusWorkspace[], absolute: string): AcadusWorkspace[] {
  return workspaces
    .filter((w) => w.relativeOf(absolute) !== undefined)
    .sort((a, b) => b.root.length - a.root.length);
}

export interface ResolveWorkspaceOptions {
  /**
   * The tool's `projectPath` argument: the absolute path of a workspace folder or of any file or folder
   * inside it.
   */
  projectPath?: string | undefined;
  /** The file in the active editor, used to choose when several projects are open and no `projectPath` was given. */
  activeFilePath?: string | undefined;
}

/**
 * Choose the workspace a tool call acts on (parity item AGT-22). Rules:
 *
 * 1. With `projectPath`: the open workspace whose folder contains it (the innermost one). A relative path
 *    and a path outside every open Acadus folder are errors that list the open projects.
 * 2. Without it and with one Acadus workspace open: that one.
 * 3. Without it and with several open: the one that contains the active editor's file; when there is none,
 *    an error that lists the projects and says to pass `projectPath`.
 * 4. With none open: an error.
 *
 * Throws {@link ProjectResolutionError}, a `ToolError`, so a tool call reports it as a normal error result.
 */
export function resolveWorkspace(
  workspaces: readonly AcadusWorkspace[],
  options: ResolveWorkspaceOptions = {},
): AcadusWorkspace {
  const open = workspaces.filter((w) => !w.isDisposed);
  if (open.length === 0) {
    throw new ProjectResolutionError(
      'No Acadus project is open. Open a folder that contains .acadus/manifest.yaml, or run Acadus: Initialize Research Project.',
    );
  }
  const { projectPath, activeFilePath } = options;
  if (projectPath !== undefined && projectPath.trim() !== '') {
    const path = projectPath.trim();
    const isAbsolute = /^([A-Za-z]:[\\/]|[\\/]|\\\\)/.test(path);
    if (!isAbsolute) {
      throw new ProjectResolutionError(
        `projectPath must be an absolute path, not '${projectPath}'. Open projects: ${describe(open)}.`,
      );
    }
    const match = containing(open, path)[0];
    if (!match) {
      throw new ProjectResolutionError(
        `No open Acadus project contains '${projectPath}'. Open projects: ${describe(open)}.`,
      );
    }
    return match;
  }
  if (open.length === 1) return open[0] as AcadusWorkspace;
  if (activeFilePath !== undefined) {
    const match = containing(open, activeFilePath)[0];
    if (match) return match;
  }
  throw new ProjectResolutionError(
    `Several Acadus projects are open: ${describe(open)}. Pass projectPath.`,
  );
}

/**
 * The open Acadus workspaces of this window, and the choice among them. Implemented by the extension, which
 * knows the workspace folders and the active editor. Tool Ops code calls `resolve(projectPath)` first and
 * works with the result.
 */
export interface WorkspaceResolver {
  /** Every open workspace folder with Acadus (one that has `.acadus/manifest.yaml`). */
  list(): readonly AcadusWorkspace[];
  /** {@link resolveWorkspace} over `list()` with the active editor's file filled in. */
  resolve(projectPath?: string): AcadusWorkspace;
}

/** A {@link WorkspaceResolver} over functions that report the workspaces and the active file. */
export function createWorkspaceResolver(
  list: () => readonly AcadusWorkspace[],
  activeFilePath: () => string | undefined,
): WorkspaceResolver {
  return {
    list,
    resolve: (projectPath) =>
      resolveWorkspace(list(), { projectPath, activeFilePath: activeFilePath() }),
  };
}
