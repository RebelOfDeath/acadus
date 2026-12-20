import {
  createTestWorkspace,
  sourceResources,
  type TestPlatform,
  type TestWorkspaceOptions,
} from '../../src/testing';
import type { AcadusWorkspace, ServiceRegistration } from '../../src/contracts';
import { registerLatexServices } from '../../src/latex';

export const ROOT = '/project';

/** Project-relative file contents to absolute in-memory paths. */
export function projectFiles(files: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(files).map(([name, text]) => [`${ROOT}/${name}`, text]));
}

export interface LatexTestWorkspace {
  workspace: AcadusWorkspace;
  platform: TestPlatform;
  /** Absolute path of a project-relative path. */
  abs(relative: string): string;
}

/** A workspace over the in-memory file system with the LaTeX services registered and the real bundled `.sty` files. */
export function latexWorkspace(
  files: Record<string, string> = {},
  options: Omit<TestWorkspaceOptions, 'files' | 'root'> & {
    registrations?: readonly ServiceRegistration[];
  } = {},
): LatexTestWorkspace {
  const { workspace, platform } = createTestWorkspace({
    ...options,
    root: ROOT,
    files: projectFiles(files),
    platform: { resources: sourceResources(), ...options.platform },
    registrations: [registerLatexServices, ...(options.registrations ?? [])],
  });
  return { workspace, platform, abs: (relative) => `${ROOT}/${relative}` };
}

/** The text of a file in the in-memory file system. */
export async function readProjectText(ctx: LatexTestWorkspace, relative: string): Promise<string> {
  return await ctx.platform.fs.readText(ctx.abs(relative));
}
