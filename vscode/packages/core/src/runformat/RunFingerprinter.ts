import path from 'node:path';
import type { Operation } from '../contracts/progress';
import { CancelledError, throwIfCancelled } from '../contracts/cancellation';
import { NO_OPERATION } from '../contracts/progress';
import type { AcadusWorkspace } from '../contracts/workspace';
import { serviceKey } from '../contracts/workspace';
import { GitHeadKey } from '../git/GitHead';
import type { ArtifactDecl, Producer } from '../model/provenance';
import type { EnvironmentIdentity } from '../model/runRecord';
import { formatInstant } from '../records/instants';
import { FingerprintDetailsKey } from './FingerprintService';

/** The fingerprint right after a run, as a run record holds it. Kotlin: `ExecutionService.AfterRun`. */
export interface RunFingerprint {
  readonly inputsHash: string;
  /** Output hashes of the artifacts the run wrote; an empty hash is left out. */
  readonly outputsHash: Record<string, string>;
  /** The full `HEAD` object id of the script's repository, `null` outside git and before the first commit. */
  readonly commit: string | null;
  /** When the fingerprint was taken. */
  readonly producedAt: string;
  readonly dirty: boolean;
  readonly inGit: boolean;
  /** The script's repository relative to the project root, only when it is not the project root's own repository. */
  readonly repoRoot: string | null;
  readonly patchHash: string | null;
}

/**
 * The fingerprint a run record keeps (RUN-10). The built-in runner calls it when the process has ended; it is also what a
 * test of the "written since" rule exercises. Kotlin: `ExecutionService.fingerprintAfterRun`, `artifactsWrittenSince`
 * and `repoRootRelativeToProject`.
 */
export interface RunFingerprinter {
  /**
   * The artifacts whose file was last modified at or after `startedAtMs` (milliseconds, truncated): the ones this run
   * wrote. A missing file, a folder and a file last modified before the start are not.
   */
  artifactsWrittenSince(
    artifacts: readonly ArtifactDecl[],
    startedAtMs: number,
  ): Promise<ArtifactDecl[]>;
  /**
   * The hash of what the producer reads, the hash of each output the run wrote (a file last modified before the run
   * started is not this run's, and has no hash), and the commit and dirty flag of the git repository that holds the
   * producer's script. `null` when it cannot be computed; the run record is then written without it and cannot be
   * exported. Cancellation is passed on: this throws when `operation.token` is cancelled.
   */
  afterRun(
    producer: Producer,
    startedAtMs: number,
    environment: EnvironmentIdentity,
    operation?: Operation,
  ): Promise<RunFingerprint | null>;
}
export const RunFingerprinterKey = serviceKey<RunFingerprinter>('acadus.runFingerprinter');

export class RunFingerprinterImpl implements RunFingerprinter {
  constructor(private readonly workspace: AcadusWorkspace) {}

  async artifactsWrittenSince(
    artifacts: readonly ArtifactDecl[],
    startedAtMs: number,
  ): Promise<ArtifactDecl[]> {
    const written: ArtifactDecl[] = [];
    for (const artifact of artifacts) {
      const stat = await this.workspace.platform.fs.stat(this.workspace.resolve(artifact.path));
      // `mtimeMs` is a double of nanoseconds; the small offset keeps a time of exactly N ms from reading as N - 1.
      if (stat?.type === 'file' && Math.floor(stat.mtimeMs + 0.001) >= startedAtMs)
        written.push(artifact);
    }
    return written;
  }

  async afterRun(
    producer: Producer,
    startedAtMs: number,
    environment: EnvironmentIdentity,
    operation: Operation = NO_OPERATION,
  ): Promise<RunFingerprint | null> {
    const { token } = operation;
    try {
      const fingerprints = this.workspace.get(FingerprintDetailsKey);
      const fs = this.workspace.platform.fs;
      // Hashes of files a script has just written must not come from the cache.
      fingerprints.invalidateCache();
      throwIfCancelled(token);
      const inputsHash = await fingerprints.inputsHash(producer, { environment });
      if (inputsHash.length === 0) return null;
      const written = await this.artifactsWrittenSince(producer.artifacts, startedAtMs);
      const base = this.workspace.root;
      const script = path.isAbsolute(producer.script)
        ? producer.script
        : path.join(base, producer.script);
      const args: string[] = [];
      for (const arg of producer.args) {
        if (!arg.startsWith('-') && (await fs.stat(path.join(base, arg))) !== undefined)
          args.push(arg);
      }
      const ownFiles = [...new Set([producer.script, ...producer.inputs, ...args])];
      const gitHead = this.workspace.get(GitHeadKey);
      throwIfCancelled(token);
      const git = await gitHead.inspect(script, { ownFiles, ownBase: base, token });
      throwIfCancelled(token);
      const outputsHash: Record<string, string> = {};
      for (const artifact of written) {
        const hash = await fingerprints.outputHash(artifact);
        if (hash.length > 0) outputsHash[artifact.id] = hash;
      }
      return {
        inputsHash,
        outputsHash,
        commit: git.commit,
        producedAt: formatInstant(this.workspace.platform.clock.now()),
        dirty: git.dirty,
        inGit: git.inGit,
        repoRoot: await this.repoRootRelativeToProject(git.root, base),
        patchHash: git.patchHash,
      };
    } catch (error) {
      if (error instanceof CancelledError) throw error;
      throwIfCancelled(token);
      return null;
    }
  }

  /** Where the script's repository is, relative to the project root, when it is not the project root's own repository; else `null`. */
  private async repoRootRelativeToProject(
    root: string | null,
    base: string,
  ): Promise<string | null> {
    if (root === null) return null;
    const gitHead = this.workspace.get(GitHeadKey);
    const projectRepo = await gitHead.repositoryRoot(base);
    if (projectRepo !== null && projectRepo === root) return null;
    let canonicalBase = base;
    try {
      canonicalBase = await this.workspace.platform.fs.realpath(base);
    } catch {
      // keep the path as given
    }
    const relative = path.relative(canonicalBase, root);
    if (path.isAbsolute(relative)) return root.replace(/\\/g, '/');
    const text = relative.replace(/\\/g, '/');
    return text.length === 0 ? '.' : text;
  }
}
