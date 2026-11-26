import type { FeedbackDraftData, FeedbackEdit } from './protocol';

/** The text next to the checkbox of a draft (parity item ACT-97). */
export function draftHeading(draft: Pick<FeedbackDraftData, 'kind' | 'ideaId' | 'type'>): string {
  return draft.kind === 'ideation-edit'
    ? `Edit of ${draft.ideaId} (statement)`
    : `Suggest a ${draft.type}`;
}

/** The label above the statement. */
export function statementLabel(kind: FeedbackDraftData['kind']): string {
  return kind === 'ideation-edit' ? 'New statement' : 'Statement';
}

/** The starting edits: every draft kept, as drafted. */
export function initialEdits(drafts: readonly FeedbackDraftData[]): FeedbackEdit[] {
  return drafts.map((draft) => ({
    index: draft.index,
    use: true,
    label: draft.label,
    statement: draft.statement,
    rationale: draft.rationale,
  }));
}

/** How many edits will be filed: kept, with a statement that is not blank. */
export function filedCount(edits: readonly FeedbackEdit[]): number {
  return edits.filter((edit) => edit.use && edit.statement.trim() !== '').length;
}
