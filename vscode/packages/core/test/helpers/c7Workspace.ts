import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  AcadusWorkspace,
  PlatformServices,
  Resources,
  ServiceRegistration,
} from '../../src/contracts';
import { FileDocuments, NodeEnvironment, NodeFileSystem, NodeProcessRunner } from '../../src/node';
import { createTestWorkspace, sourceResources, type TestPlatform } from '../../src/testing';

const execFileAsync = promisify(execFile);

/** Environment for real git calls that ignores the developer's own git configuration. */
export const GIT_TEST_ENV: Record<string, string | undefined> = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
};

export interface RealWorkspaceOptions {
  registrations?: readonly ServiceRegistration[];
  /** Replace seams, for example `process` with a wrapper around the real runner. */
  platform?: Partial<PlatformServices>;
  env?: Record<string, string | undefined>;
  resources?: boolean;
}

/** A workspace over a real folder: real file system, real processes (git), test doubles for the rest. */
export function createRealWorkspace(
  root: string,
  options: RealWorkspaceOptions = {},
): { workspace: AcadusWorkspace; platform: TestPlatform } {
  const env = new NodeEnvironment({ env: options.env ?? GIT_TEST_ENV });
  const fs = new NodeFileSystem();
  const result = createTestWorkspace({
    root,
    registrations: options.registrations,
    platform: {
      fs,
      documents: new FileDocuments(fs),
      process: new NodeProcessRunner(env),
      env,
      ...(options.resources ? { resources: bundledResources() } : {}),
      ...options.platform,
    },
  });
  return result;
}

/** Run git for test setup, in `cwd`. */
export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd, env: GIT_TEST_ENV });
  return stdout;
}

/** A bare repository standing in for the Overleaf remote, with `main.tex` seeded on branch `main`. */
export class FakeOverleafRemote {
  private constructor(
    readonly dir: string,
    private readonly scratch: string,
  ) {}

  static async create(dir: string, scratch: string, seed = 'seed'): Promise<FakeOverleafRemote> {
    await mkdir(dir, { recursive: true });
    await git(dir, 'init', '--bare');
    const remote = new FakeOverleafRemote(dir, scratch);
    await remote.commit({ 'main.tex': seed }, 'seed');
    return remote;
  }

  get url(): string {
    return `file://${this.dir}`;
  }

  private async clone(name: string): Promise<string> {
    const target = path.join(this.scratch, `${name}-${Math.random().toString(36).slice(2)}`);
    await mkdir(target, { recursive: true });
    await git(target, 'clone', this.dir, '.');
    // A plain clone checks out the bare repo's HEAD (often an unborn `master`); the tests push to `main`.
    try {
      await git(target, 'checkout', '-B', 'main', 'origin/main');
    } catch {
      await git(target, 'checkout', '-B', 'main');
    }
    return target;
  }

  /** Commit files directly to the remote, as a collaborator on Overleaf would. `null` deletes. */
  async commit(
    files: Record<string, string | Uint8Array | null>,
    message = 'remote change',
  ): Promise<void> {
    const work = await this.clone('edit');
    for (const [rel, content] of Object.entries(files)) {
      const target = path.join(work, rel);
      if (content === null) {
        await git(work, 'rm', '-q', '-f', rel);
      } else {
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, content);
      }
    }
    await git(work, 'add', '-A');
    await git(
      work,
      '-c',
      'user.email=remote@test.com',
      '-c',
      'user.name=Remote',
      'commit',
      '-m',
      message,
    );
    await git(work, 'push', 'origin', 'HEAD:main');
  }

  /** The content of `rel` on the remote's `main`, or `undefined` when it is absent. */
  async read(rel: string): Promise<string | undefined> {
    return (await this.readBytes(rel))?.toString('utf8');
  }

  async readBytes(rel: string): Promise<Buffer | undefined> {
    try {
      const { stdout } = await execFileAsync('git', ['show', `main:${rel}`], {
        cwd: this.dir,
        env: GIT_TEST_ENV,
        encoding: 'buffer',
        maxBuffer: 64 * 1024 * 1024,
      });
      return stdout;
    } catch {
      return undefined;
    }
  }

  /** Every file path on the remote's `main`. */
  async files(): Promise<string[]> {
    return (await git(this.dir, 'ls-tree', '-r', '--name-only', 'main'))
      .split('\n')
      .filter(Boolean);
  }

  async log(): Promise<string[]> {
    return (await git(this.dir, 'log', 'main', '--format=%an|%ae|%s')).trim().split('\n');
  }

  async head(): Promise<string> {
    return (await git(this.dir, 'rev-parse', 'main')).trim();
  }
}

/** The text standing in for `latex/acadus.sty` (a resource of the LaTeX workstream) when the real folder does not have it yet. */
export const STAND_IN_ACADUS_STY =
  '\\ProvidesPackage{acadus}\n% stand-in for the bundled acadus.sty\n';

/**
 * The bundled resources of `packages/core/resources/`, plus a stand-in `latex/acadus.sty` when that file is
 * not there (the LaTeX workstream copies it). Everything else is the real file.
 */
export function bundledResources(): Resources {
  const base = sourceResources();
  return {
    path: (relative) => base.path(relative),
    readText: async (relative) => {
      try {
        return await base.readText(relative);
      } catch (error) {
        if (relative === 'latex/acadus.sty') return STAND_IN_ACADUS_STY;
        throw error;
      }
    },
    list: (relativeDir) => base.list(relativeDir),
  };
}
