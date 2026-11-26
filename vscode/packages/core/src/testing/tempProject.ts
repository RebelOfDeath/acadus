import { randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/** A directory prefix with a space, non-ASCII letters and an astral character, to catch path bugs early. */
export const HOSTILE_DIR_PREFIX = 'acadus tëst 项目 🧪 ';

export interface TempProjectOptions {
  /** Prefix of the temporary directory name. Default `acadus-`. */
  prefix?: string;
  /** Use {@link HOSTILE_DIR_PREFIX}: spaces and unicode in the project path. Ignored when `prefix` is set. */
  hostileName?: boolean;
  /** Extra files written after the copy, as project-relative path to content. Parent folders are created. */
  files?: Record<string, string | Uint8Array>;
}

export interface TempProject {
  /** Absolute, symlink-free path of the project directory. */
  readonly dir: string;
  /** Join path segments onto the project directory. */
  resolve(...segments: string[]): string;
  /** Delete the directory. Safe to call more than once. */
  dispose(): Promise<void>;
}

/**
 * Create a temporary project directory, optionally filled from a fixture folder.
 *
 * The fixture is copied, never used in place. Symlinks inside it are copied as symlinks. The returned
 * directory is resolved through `realpath`, so it compares equal to what the code under test reports
 * (on macOS `os.tmpdir()` is itself behind a symlink).
 */
export async function createTempProject(
  fixtureDir?: string,
  options: TempProjectOptions = {},
): Promise<TempProject> {
  const prefix = options.prefix ?? (options.hostileName ? HOSTILE_DIR_PREFIX : 'acadus-');
  const created = await mkdtemp(path.join(await realpath(os.tmpdir()), prefix));
  const dir = await realpath(created);
  const project: TempProject = {
    dir,
    resolve: (...segments) => path.join(dir, ...segments),
    dispose: () => removeDir(dir),
  };
  try {
    if (fixtureDir !== undefined) {
      await cp(fixtureDir, dir, { recursive: true, verbatimSymlinks: true, errorOnExist: false });
    }
    for (const [relative, content] of Object.entries(options.files ?? {})) {
      const target = path.join(dir, relative);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, content);
    }
  } catch (error) {
    await project.dispose();
    throw error;
  }
  return project;
}

async function removeDir(dir: string): Promise<void> {
  // Retries cover Windows, where a just-closed file can keep its folder busy for a moment.
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}

/** Keeps track of the projects a test creates so one call cleans up all of them. */
export class TempProjects {
  private readonly projects = new Map<string, TempProject>();

  async create(fixtureDir?: string, options?: TempProjectOptions): Promise<TempProject> {
    const project = await createTempProject(fixtureDir, options);
    const id = randomUUID();
    this.projects.set(id, project);
    return {
      ...project,
      dispose: async () => {
        this.projects.delete(id);
        await project.dispose();
      },
    };
  }

  /** Number of projects not yet disposed. */
  get size(): number {
    return this.projects.size;
  }

  async disposeAll(): Promise<void> {
    const all = [...this.projects.values()];
    this.projects.clear();
    await Promise.all(all.map((project) => project.dispose()));
  }
}
