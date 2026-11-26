import path from 'node:path';
import { ToolError } from '../contracts/errors';
import { ProvenanceGraphServiceKey, StalenessDetectorKey } from '../contracts/services';
import type { AcadusWorkspace } from '../contracts/workspace';
import { AcadusProjectDetector } from '../manifest/AcadusProjectDetector';
import type { ArtifactKind } from '../model/provenance';

/** Thrown for a failure the calling agent should read verbatim. Alias of {@link ToolError}; Kotlin: `toolError`. */
export function toolError(message: string): never {
  throw new ToolError(message);
}

/** Most tools need an Acadus project (a `.acadus/` folder); this is the check and its message. */
export async function requireAcadusProject(workspace: AcadusWorkspace): Promise<void> {
  if (!(await AcadusProjectDetector.isEnabled(workspace.platform.fs, workspace.root))) {
    toolError(
      'This project is not an Acadus project yet (no .acadus/ directory). Call acadus_initialize_project first.',
    );
  }
}

/**
 * Resolve a project-relative path against the canonical project folder, refusing anything that resolves
 * outside it (also through symbolic links and `..`). A leading `/` is stripped. The path need not exist.
 * Kotlin: `Project.resolveInProject`; parity item AGT-27.
 */
export async function resolveInProject(
  workspace: AcadusWorkspace,
  relativePath: string,
): Promise<string> {
  const fs = workspace.platform.fs;
  const base = await canonical(fs, workspace.root);
  const stripped = relativePath.replace(/^[/\\]+/, '');
  const target = await canonical(fs, path.resolve(base, stripped));
  const inside = path.relative(base, target);
  if (inside === '..' || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside)) {
    toolError(`Path '${relativePath}' is outside the project directory.`);
  }
  return target;
}

/** `realpath` of the longest existing prefix, with the rest appended: the canonical form of a path that may not exist yet. */
async function canonical(fs: AcadusWorkspace['platform']['fs'], target: string): Promise<string> {
  const rest: string[] = [];
  let current = target;
  for (;;) {
    try {
      const real = await fs.realpath(current);
      return rest.length === 0 ? real : path.join(real, ...rest.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return target;
      rest.push(path.basename(current));
      current = parent;
    }
  }
}

/** The project-relative path (with `/`) of an absolute path inside the project, else the path as it is. Kotlin: `Project.relativize`. */
export async function relativize(workspace: AcadusWorkspace, absolute: string): Promise<string> {
  const fs = workspace.platform.fs;
  const base = await canonical(fs, workspace.root);
  const file = await canonical(fs, absolute);
  const inside = path.relative(base, file);
  if (
    inside === '' ||
    inside === '..' ||
    inside.startsWith(`..${path.sep}`) ||
    path.isAbsolute(inside)
  ) {
    return file;
  }
  return inside.split(path.sep).join('/');
}

/**
 * The 1-based line of `offset` in a project-relative file, read through `Documents` so unsaved text counts,
 * or `null` when the file cannot be read or the offset is out of range. Kotlin: `Project.lineOf`.
 */
export async function lineOf(
  workspace: AcadusWorkspace,
  relativePath: string,
  offset: number,
): Promise<number | null> {
  let text: string;
  try {
    text = await workspace.platform.documents.readText(workspace.resolve(relativePath));
  } catch {
    return null;
  }
  if (offset < 0 || offset > text.length) return null;
  let line = 1;
  for (let i = 0; i < offset; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

/**
 * Rebuild the provenance graph and recompute staleness before returning, the way Reindex does. Manifest
 * writes only schedule a rebuild of their own, so a tool that must see its own write calls this.
 */
export async function rebuildGraph(workspace: AcadusWorkspace): Promise<void> {
  await workspace.get(ProvenanceGraphServiceKey).rebuild();
  await workspace.get(StalenessDetectorKey).recomputeAll();
}

/** The last `maxChars` characters of `text`, prefixed with an ellipsis when it was cut. Kotlin: `String.tail`. */
export function tail(text: string, maxChars: number): string {
  return text.length <= maxChars ? text : `…${text.slice(text.length - maxChars)}`;
}

/** Kotlin: `parseArtifactKind`. */
export function parseArtifactKind(kind: string): ArtifactKind {
  const wanted = kind.trim().toLowerCase();
  if (wanted === 'figure' || wanted === 'value') return wanted;
  return toolError(`Unknown artifact kind '${kind}'. Use 'figure' or 'value'.`);
}
