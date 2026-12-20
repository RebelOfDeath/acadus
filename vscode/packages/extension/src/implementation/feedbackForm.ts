import type { ProposalDraft } from '@acadus/core';
import type { FeedbackData, FeedbackDraftView, FeedbackValues } from '@acadus/webview-ui/forms';

/** The drafts as the form of the forms area shows them (`edit` and `suggest` are the two kinds of proposal). */
export function feedbackData(drafts: readonly ProposalDraft[]): FeedbackData {
  return {
    drafts: drafts.map((draft): FeedbackDraftView => ({
      kind: draft.kind === 'ideation-edit' ? 'edit' : 'suggest',
      ideaId: draft.ideaId,
      type: draft.type,
      label: draft.label,
      statement: draft.statement,
      rationale: draft.rationale,
    })),
  };
}

/**
 * The drafts the person kept, with the text as edited (Kotlin: `FeedbackDialog.confirmed`). The form returns only
 * the drafts that stayed checked and have a statement; an index that names no draft is ignored. A form closed
 * without filing (`undefined`) files nothing.
 */
export function keptDrafts(
  drafts: readonly ProposalDraft[],
  values: FeedbackValues | undefined,
): ProposalDraft[] | undefined {
  if (values === undefined) return undefined;
  const kept: ProposalDraft[] = [];
  for (const entry of values.drafts) {
    const original = drafts[entry.index];
    if (!original) continue;
    kept.push({
      ...original,
      label: entry.label,
      statement: entry.statement,
      rationale: entry.rationale,
    });
  }
  return kept;
}
