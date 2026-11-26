import type { AcadusWorkspace } from '../contracts';

/**
 * What the fingerprint of a run records about the repository. Kotlin: `VcsProvenanceService`.
 * Both answers degrade to "no repository": a project outside git has no commit and is not dirty.
 */
export interface VcsProvenance {
  /** The first 7 characters of HEAD, or `null` outside a repository or before the first commit. */
  currentCommit(): Promise<string | null>;
  /** True when tracked files have staged or unstaged changes. */
  isDirty(): Promise<boolean>;
}

const GIT_TIMEOUT_MS = 10_000;

/** {@link VcsProvenance} over the `git` command line, run in the workspace folder. */
export class GitCliVcsProvenance implements VcsProvenance {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private async git(...args: string[]): Promise<{ ok: boolean; stdout: string }> {
    const result = await this.workspace.platform.process.run({
      argv: ['git', ...args],
      cwd: this.workspace.root,
      timeoutMs: GIT_TIMEOUT_MS,
    });
    return {
      ok: !result.startError && result.exitCode === 0 && !result.timedOut,
      stdout: result.stdout,
    };
  }

  async currentCommit(): Promise<string | null> {
    const head = await this.git('rev-parse', 'HEAD');
    const sha = head.stdout.trim();
    return head.ok && sha.length > 0 ? sha.slice(0, 7) : null;
  }

  async isDirty(): Promise<boolean> {
    const status = await this.git('status', '--porcelain', '--untracked-files=no');
    return status.ok && status.stdout.trim().length > 0;
  }
}
