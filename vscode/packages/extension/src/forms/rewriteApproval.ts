// The rewrite approval flow (RWR-17 to RWR-19, ACT-100): each proposed rewrite is shown for approval and, when
// approved, written over its passage with the checks of `RewriteApprovalFlow.tryApplyRewrite`.
import {
  executionSucceeded,
  type Documents,
  type ProposedRewrite,
  type PropagationResult,
  type Prompts,
} from '@acadus/core';

/** Where a manuscript file is, from its project-relative path. `undefined` when there is no project folder. */
export type ResolvePath = (relativePath: string) => string | undefined;

function isMissing(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT'
  );
}

/**
 * Write `replacement` (the proposed passage unless the caller edited it) over the rewrite's original passage.
 * Returns `undefined` on success, else the reason the rewrite was skipped. The offsets refer to the text of
 * `Documents.readText`, which has `\n` line endings, so a CRLF document needs no conversion here (decision
 * L10). The edit is one undo step and the document is saved. Shared by the approval flow and the MCP tool
 * `acadus_apply_rewrite`.
 */
export async function tryApplyRewrite(
  deps: { documents: Documents; resolve: ResolvePath },
  rewrite: ProposedRewrite,
  replacement: string = rewrite.proposedSentence,
): Promise<string | undefined> {
  const path = deps.resolve(rewrite.manuscriptPath);
  if (path === undefined) return 'project directory not found';
  let text: string;
  try {
    text = await deps.documents.readText(path);
  } catch (error) {
    return isMissing(error)
      ? `${rewrite.manuscriptPath} not found`
      : `${rewrite.manuscriptPath} is not a text file`;
  }
  if (text.includes('\u0000')) return `${rewrite.manuscriptPath} is not a text file`;

  let start: number;
  let end: number;
  if (rewrite.sentenceStartOffset >= 0 && rewrite.sentenceEndOffset >= 0) {
    start = rewrite.sentenceStartOffset;
    end = rewrite.sentenceEndOffset;
    if (end > text.length || start > end) return 'document changed since rewrite was proposed';
    if (text.slice(start, end) !== rewrite.originalSentence)
      return 'sentence changed since rewrite was proposed';
  } else {
    // Without offsets: the first exact occurrence of the original text, anchors included.
    start = text.indexOf(rewrite.originalSentence);
    if (start < 0) return 'sentence not found in document';
    end = start + rewrite.originalSentence.length;
  }
  const applied = await deps.documents.applyEdits(path, [{ start, end, newText: replacement }], {
    label: 'Acadus: apply rewrite',
    save: true,
    expectedText: text,
  });
  return applied ? undefined : 'document changed since rewrite was proposed';
}

export interface FlowSummary {
  failures: number;
  approved: number;
  skipped: number;
}

export interface RewriteFlowDeps {
  prompts: Pick<Prompts, 'approveDiff' | 'notify'>;
  documents: Documents;
  resolve: ResolvePath;
  /** The run-failure notification, specified with the run flow (running.md). */
  notifyRunFailure(result: PropagationResult): void | Promise<void>;
  /** Called after the first approved rewrite that was applied (the onboarding step "Approve a rewrite"). */
  markApproved(): void | Promise<void>;
}

/** "Regenerated 2 producers, 3 artifacts updated, 1 rewrite proposed" (`AcadusNotifications.notifyRunSuccess`). */
export function runSuccessText(
  producerCount: number,
  artifactCount: number,
  rewriteCount: number,
  rewriteAttempts = 0,
): string {
  const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
  const parts = [
    `Regenerated ${plural(producerCount, 'producer')}`,
    `${plural(artifactCount, 'artifact')} updated`,
  ];
  if (rewriteCount > 0) parts.push(`${plural(rewriteCount, 'rewrite')} proposed`);
  else if (rewriteAttempts > 0) {
    parts.push(
      `AI rewrite checked ${plural(rewriteAttempts, 'passage')}, no wording change needed`,
    );
  }
  return parts.join(', ');
}

/** Review each proposed rewrite one by one, apply the approved ones, and summarise (RWR-18). */
export async function runRewriteApprovalFlow(
  deps: RewriteFlowDeps,
  results: readonly PropagationResult[],
): Promise<FlowSummary> {
  const failures = results.filter((r) => !executionSucceeded(r.executed));
  const successes = results.filter((r) => executionSucceeded(r.executed));
  for (const failure of failures) await deps.notifyRunFailure(failure);

  const rewrites = successes.flatMap((r) => r.proposedRewrites);
  let approved = 0;
  let skipped = 0;
  let marked = false;
  for (const rewrite of rewrites) {
    if (rewrite.originalSentence === rewrite.proposedSentence) continue;
    const yes = await deps.prompts.approveDiff({
      title: 'Proposed Prose Rewrite',
      original: rewrite.originalSentence,
      proposed: rewrite.proposedSentence,
      originalLabel: 'Original',
      proposedLabel: 'Proposed',
      approveLabel: 'Approve',
      rejectLabel: 'Reject',
    });
    if (!yes) {
      skipped++;
      continue;
    }
    const reason = await tryApplyRewrite(deps, rewrite);
    if (reason === undefined) {
      approved++;
      if (!marked) {
        marked = true;
        await deps.markApproved();
      }
    } else {
      skipped++;
      void deps.prompts.notify({ level: 'warning', message: `Rewrite skipped: ${reason}` });
    }
  }

  if (successes.length > 0) {
    const artifacts = successes.reduce(
      (sum, r) => sum + r.updatedArtifacts.filter((a) => a.changed).length,
      0,
    );
    const attempts = successes.reduce((sum, r) => sum + r.rewriteAttempts, 0);
    void deps.prompts.notify({
      level: 'info',
      message: runSuccessText(successes.length, artifacts, rewrites.length, attempts),
    });
  }
  return { failures: failures.length, approved, skipped };
}
