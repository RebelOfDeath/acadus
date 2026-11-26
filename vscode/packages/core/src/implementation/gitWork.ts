import type { CancellationToken } from '../contracts/cancellation';
import type { ProcessRunner } from '../contracts/process';

/** A git command that failed, timed out or could not start. Kotlin: `GitFailure`. */
export class GitFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GitFailure';
  }
}

/** What one git command printed and how it ended. Kotlin: `GitWork.Output`. */
export interface GitOutput {
  readonly code: number | null;
  readonly out: string;
  readonly err: string;
  readonly ok: boolean;
}

/** A command that takes longer than this is ended and reported as "did not finish in time". */
export const GIT_TIMEOUT_MS = 120_000;

function lines(text: string): string[] {
  return text.split(/\r\n|\n|\r/);
}

/**
 * The git commands the implementation flow needs, run with the `git` program in `dir` through the process
 * runner. Commits made here carry no trailer and no co-author line. Kotlin: `GitWork`.
 *
 * Every command runs with `GIT_TERMINAL_PROMPT=0` and standard input closed, so git never waits for a
 * person. A command that exits non-zero is an {@link GitOutput} with `ok` false; a command that cannot
 * start or does not finish in {@link GIT_TIMEOUT_MS} throws {@link GitFailure}.
 */
export class GitWork {
  constructor(
    private readonly processes: ProcessRunner,
    readonly dir: string,
    private readonly options: { timeoutMs?: number; token?: CancellationToken } = {},
  ) {}

  async run(...args: string[]): Promise<GitOutput> {
    const result = await this.processes.run({
      argv: ['git', ...args],
      cwd: this.dir,
      env: { GIT_TERMINAL_PROMPT: '0' },
      timeoutMs: this.options.timeoutMs ?? GIT_TIMEOUT_MS,
      ...(this.options.token ? { token: this.options.token } : {}),
    });
    if (result.startError) {
      throw new GitFailure(`git ${args.join(' ')} could not start: ${result.startError.message}`);
    }
    if (result.timedOut) throw new GitFailure(`git ${args.join(' ')} did not finish in time`);
    return {
      code: result.exitCode,
      out: result.stdout,
      err: result.stderr,
      ok: result.exitCode === 0 && !result.cancelled,
    };
  }

  /** Runs a command that must succeed and returns its trimmed output. */
  private async must(...args: string[]): Promise<string> {
    const output = await this.run(...args);
    if (!output.ok) {
      const reason = output.err.trim() || output.out.trim();
      throw new GitFailure(`git ${args[0] ?? ''} failed: ${reason}`);
    }
    return output.out.trim();
  }

  async isRepository(): Promise<boolean> {
    const output = await this.run('rev-parse', '--is-inside-work-tree');
    return output.ok && output.out.trim() === 'true';
  }

  /** The full id of HEAD, or `undefined` before the first commit. */
  async head(): Promise<string | undefined> {
    const output = await this.run('rev-parse', '--verify', '-q', 'HEAD');
    const id = output.out.trim();
    return output.ok && id.length > 0 ? id : undefined;
  }

  /** The full id of the commit `rev` names, or `undefined`. */
  async resolve(rev: string): Promise<string | undefined> {
    const output = await this.run('rev-parse', '--verify', '-q', `${rev}^{commit}`);
    const id = output.out.trim();
    return output.ok && id.length > 0 ? id : undefined;
  }

  async currentBranch(): Promise<string | undefined> {
    const output = await this.run('symbolic-ref', '--short', '-q', 'HEAD');
    const name = output.out.trim();
    return output.ok && name.length > 0 ? name : undefined;
  }

  async branchExists(name: string): Promise<boolean> {
    return (await this.run('show-ref', '--verify', '-q', `refs/heads/${name}`)).ok;
  }

  /** Paths with changes (tracked or untracked) from `status --porcelain`, without those that start with a prefix of `ignoring`. */
  async dirtyPaths(ignoring: readonly string[] = []): Promise<string[]> {
    const output = await this.run('status', '--porcelain=v1', '--untracked-files=all');
    return lines(output.out)
      .filter((line) => line.length > 3)
      .map((line) => {
        const rest = line.slice(3);
        const arrow = rest.indexOf(' -> ');
        const path = (arrow >= 0 ? rest.slice(arrow + 4) : rest).trim();
        return path.replace(/^"+|"+$/g, '');
      })
      .filter((path) => ignoring.every((prefix) => !path.startsWith(prefix)));
  }

  /** Whether `path` is tracked at HEAD with exactly the content on disk. */
  async isCommittedUnchanged(path: string): Promise<boolean> {
    const tracked = await this.run('ls-files', '--error-unmatch', '--', path);
    if (!tracked.ok) return false;
    return (await this.run('status', '--porcelain=v1', '--', path)).out.trim().length === 0;
  }

  async worktreeAdd(path: string, branch: string, base: string): Promise<void> {
    await this.must('worktree', 'add', '-b', branch, path, base);
  }

  async worktreeRemove(path: string): Promise<void> {
    await this.run('worktree', 'remove', '--force', path);
  }

  async deleteBranch(name: string): Promise<void> {
    await this.run('branch', '-D', name);
  }

  async add(...paths: string[]): Promise<void> {
    await this.must('add', '-f', '--', ...paths);
  }

  async addAll(): Promise<void> {
    await this.must('add', '-A');
  }

  /** Commits what is staged with `message` and returns the new full commit id. */
  async commit(message: string): Promise<string> {
    await this.must('-c', 'user.useConfigOnly=false', 'commit', '--no-gpg-sign', '-m', message);
    return this.headAfterCommit();
  }

  /** Commits only `paths` (even if other changes are staged) and returns the new full commit id. */
  async commitFiles(message: string, ...paths: string[]): Promise<string> {
    await this.add(...paths);
    await this.must(
      '-c',
      'user.useConfigOnly=false',
      'commit',
      '--no-gpg-sign',
      '-m',
      message,
      '--only',
      '--',
      ...paths,
    );
    return this.headAfterCommit();
  }

  private async headAfterCommit(): Promise<string> {
    const id = await this.head();
    if (id === undefined) throw new GitFailure('git commit left no HEAD');
    return id;
  }

  /** Stages everything except `.acadus/runs/` and `.acadus/implementations/`. */
  async addAllExceptRecords(): Promise<void> {
    await this.must(
      'add',
      '-A',
      '--',
      '.',
      ':(exclude).acadus/runs',
      ':(exclude).acadus/implementations',
    );
  }

  async hasStaged(): Promise<boolean> {
    return !(await this.run('diff', '--cached', '--quiet')).ok;
  }

  /** The content of `path` at `rev`, or `undefined` when it does not exist there. Not trimmed. */
  async showFile(rev: string, path: string): Promise<string | undefined> {
    const output = await this.run('show', `${rev}:${path}`);
    return output.ok ? output.out : undefined;
  }

  /** Whether `ancestor` is an ancestor of (or the same as) `descendant`. */
  async isAncestor(ancestor: string, descendant: string): Promise<boolean> {
    return (await this.run('merge-base', '--is-ancestor', ancestor, descendant)).ok;
  }

  async changedFiles(from: string, to: string): Promise<string[]> {
    const out = await this.must('diff', '--name-only', `${from}..${to}`);
    return lines(out).filter((line) => line.trim().length > 0);
  }

  /** `<full id>\t<subject>` per commit of `from..to`, newest first. */
  async log(from: string, to: string): Promise<string[]> {
    const out = await this.must('log', '--format=%H%x09%s', `${from}..${to}`);
    return lines(out).filter((line) => line.trim().length > 0);
  }

  /** `git config user.email` of the repository, or the empty string. */
  async userEmail(): Promise<string> {
    const output = await this.run('config', 'user.email');
    return output.ok ? output.out.trim() : '';
  }
}
