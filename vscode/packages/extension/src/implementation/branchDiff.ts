import { type AcadusWorkspace, GitWork, type ReviewFile, type ReviewRequest } from '@acadus/core';
import { background } from '../kb/background';

/** Opens a review request for reading. The review editor in read-only mode resolves with nothing. */
export type ShowReview = (request: ReviewRequest) => PromiseLike<unknown>;

/** What to compare: two commits of the repository that holds `dir`. */
export interface BranchDiffRequest {
  readonly base: string;
  readonly head: string;
  /** The heading of the review. */
  readonly title: string;
}

export type BranchDiffResult =
  | { readonly kind: 'shown' }
  | { readonly kind: 'empty' }
  | { readonly kind: 'failed'; readonly message: string };

/** The implementation records are the flow's own bookkeeping and are left out of every diff. */
const RECORD_FOLDER = '.acadus/implementations/';

/**
 * The files that changed between two commits, with their content on each side, as a review request. A file
 * that does not exist on one side has `null` there. Reads git only; nothing is written.
 */
export async function branchDiffFiles(
  git: GitWork,
  base: string,
  head: string,
): Promise<ReviewFile[]> {
  const changed = (await git.changedFiles(base, head)).filter(
    (path) => !path.startsWith(RECORD_FOLDER),
  );
  const files: ReviewFile[] = [];
  for (const path of changed) {
    const before = await git.showFile(base, path);
    const after = await git.showFile(head, path);
    if (before === after) continue;
    files.push({ path, current: before ?? null, incoming: after ?? null });
  }
  return files;
}

/**
 * Shows the changes between `base` and `head` in the review editor, read-only (`show` opens it that way): one
 * entry per changed file, the base on the current side and the branch on the incoming side. It is a way to read
 * the change; nothing is applied and nothing is merged.
 */
export async function showBranchDiff(
  workspace: AcadusWorkspace,
  dir: string,
  request: BranchDiffRequest,
  show: ShowReview,
): Promise<BranchDiffResult> {
  const { prompts, process } = workspace.platform;
  const git = new GitWork(process, dir);
  const prepared = await background(prompts, 'Preparing the diff', () =>
    branchDiffFiles(git, request.base, request.head),
  );
  if (prepared.kind === 'cancelled') return { kind: 'shown' };
  if (prepared.kind === 'failed') return { kind: 'failed', message: prepared.message };
  if (prepared.value.length === 0) return { kind: 'empty' };
  await show({
    title: request.title,
    summary: `Base ${request.base.slice(0, 8)} on the left, branch ${request.head.slice(0, 8)} on the right.`,
    files: prepared.value,
  });
  return { kind: 'shown' };
}
