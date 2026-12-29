import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  createWorkspace,
  DirectoryResources,
  FileDocuments,
  NodeEnvironment,
  NodeFileSystem,
  NodeProcessRunner,
  type PlatformServices,
  registerLatexServices,
  registerSlidesServices,
  registerTikzServices,
  type ServiceRegistration,
  SystemClock,
} from '../../src';
import { createTestWorkspace } from '../../src/testing';
import type { useTempProjects } from '../../src/testing/vitest';

export const resources = fileURLToPath(new URL('../../resources', import.meta.url));

export function has(program: string, ...args: string[]): boolean {
  try {
    execFileSync(program, args.length > 0 ? args : ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export function hasTexFile(name: string): boolean {
  return has('kpsewhich', name);
}

export const tex = has('pdflatex') && hasTexFile('beamer.cls') && hasTexFile('textpos.sty');
export const poppler = has('pdftocairo', '-v');

/** A project on disk with real programs, and a cache and home folder of its own. */
export async function realWorkspace(
  temp: ReturnType<typeof useTempProjects>,
  files: Record<string, string | Uint8Array>,
  registrations: readonly ServiceRegistration[] = [],
  overrides: Partial<PlatformServices> = {},
) {
  const project = await temp.create(undefined, { files });
  const home = await temp.create();
  const fs = new NodeFileSystem();
  const base = createTestWorkspace();
  const env = new NodeEnvironment({
    homeDir: home.dir,
    env: { ...process.env, XDG_CACHE_HOME: home.resolve('cache') },
  });
  const platform: PlatformServices = {
    ...base.platform,
    fs,
    documents: new FileDocuments(fs),
    process: new NodeProcessRunner(env),
    env,
    clock: new SystemClock(),
    resources: new DirectoryResources(resources),
    ...overrides,
  };
  const workspace = createWorkspace({
    root: project.dir,
    platform,
    registrations: [
      registerLatexServices,
      registerTikzServices,
      registerSlidesServices,
      ...registrations,
    ],
  });
  return { project, home, workspace, platform };
}
