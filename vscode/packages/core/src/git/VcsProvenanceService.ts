import type { AcadusWorkspace } from '../contracts/workspace';
import { serviceKey } from '../contracts/workspace';
import { GitHeadKey } from './GitHead';

/**
 * The commit and the dirty flag of the project's repository as `graph.json` fingerprints record them. This differs from the
 * run record's fingerprint, which takes the full commit and a stricter dirty rule from {@link GitHead.inspect}: both exist and
 * stay as they are (RUN-40). Kotlin: `adapters/VcsProvenanceService.kt`.
 */
export interface VcsProvenanceService {
  /** The first seven characters of `HEAD` of the repository around the project root, or `null` outside git or before the first commit. */
  currentCommit(): Promise<string | null>;
  /**
   * True when `git status --porcelain=v1 --untracked-files=no` lists a change in the project's repository: a staged or
   * unstaged change to a tracked file. Untracked files do not count. The Kotlin plugin reads the IDE's change list, which
   * a VS Code extension cannot; the git command gives the same answer for the usual cases. `false` outside git.
   */
  isDirty(): Promise<boolean>;
}
export const VcsProvenanceServiceKey = serviceKey<VcsProvenanceService>('acadus.vcsProvenance');

export class VcsProvenanceServiceImpl implements VcsProvenanceService {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private async root(): Promise<string | null> {
    try {
      return await this.workspace.get(GitHeadKey).repositoryRoot(this.workspace.root);
    } catch {
      return null;
    }
  }

  async currentCommit(): Promise<string | null> {
    try {
      const root = await this.root();
      if (root === null) return null;
      const head = await this.workspace.get(GitHeadKey).head(root);
      return head === null ? null : head.slice(0, 7);
    } catch {
      return null;
    }
  }

  async isDirty(): Promise<boolean> {
    try {
      const root = await this.root();
      if (root === null) return false;
      return await this.workspace.get(GitHeadKey).hasTrackedChanges(root);
    } catch {
      return false;
    }
  }
}
