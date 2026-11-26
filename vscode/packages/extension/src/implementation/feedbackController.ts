import type { Plan, ProposalDraft } from '@acadus/core';
import type {
  FeedbackDraftData,
  FeedbackEdit,
  FeedbackProtocol,
} from '@acadus/webview-ui/feedback/protocol';
import type { RequestHandlers, WithCommon } from '@acadus/webview-ui/protocol';
import { RequestError, type WebviewLike } from '../views/messaging';
import { ViewController, type ControllerEnvironment } from '../views/ViewController';

/** The drafts as the page shows them. */
export function draftData(drafts: readonly ProposalDraft[]): FeedbackDraftData[] {
  return drafts.map((draft, index) => ({
    index,
    kind: draft.kind,
    ideaId: draft.ideaId,
    type: draft.type,
    label: draft.label,
    statement: draft.statement,
    rationale: draft.rationale,
  }));
}

function isEdit(value: unknown): value is FeedbackEdit {
  if (typeof value !== 'object' || value === null) return false;
  const edit = value as Record<string, unknown>;
  return (
    Number.isInteger(edit['index']) &&
    typeof edit['use'] === 'boolean' &&
    typeof edit['label'] === 'string' &&
    typeof edit['statement'] === 'string' &&
    typeof edit['rationale'] === 'string'
  );
}

/**
 * The drafts the person kept, with the text as edited (Kotlin: `FeedbackDialog.confirmed`). A draft with a blank
 * statement is left out, as is one the page does not mention. The edits come from the page, so one that names no
 * draft, or has the wrong shape, is ignored.
 */
export function confirmedDrafts(
  drafts: readonly ProposalDraft[],
  edits: readonly unknown[],
): ProposalDraft[] {
  const byIndex = new Map<number, FeedbackEdit>();
  for (const edit of edits) if (isEdit(edit)) byIndex.set(edit.index, edit);
  const kept: ProposalDraft[] = [];
  drafts.forEach((draft, index) => {
    const edit = byIndex.get(index);
    if (!edit || !edit.use || edit.statement.trim() === '') return;
    kept.push({
      ...draft,
      label: edit.label.trim(),
      statement: edit.statement.trim(),
      rationale: edit.rationale.trim(),
    });
  });
  return kept;
}

/** The extension side of the feedback form. `done` is called once, with what was kept or `undefined`. */
export class FeedbackController extends ViewController<FeedbackProtocol> {
  private finished = false;

  constructor(
    webview: WebviewLike,
    env: ControllerEnvironment,
    private readonly plan: Plan,
    private readonly drafts: readonly ProposalDraft[],
    private readonly done: (chosen: ProposalDraft[] | undefined) => void,
  ) {
    super(webview, env);
  }

  protected requests(): Omit<RequestHandlers<WithCommon<FeedbackProtocol>>, 'command'> {
    return {
      submit: ({ edits }) => {
        if (!Array.isArray(edits)) throw new RequestError('The form sent no edits.', 'bad-request');
        this.finish(confirmedDrafts(this.drafts, edits));
      },
      cancel: () => this.finish(undefined),
    };
  }

  protected async push(): Promise<void> {
    await this.endpoint.emit('state', { planId: this.plan.id, drafts: draftData(this.drafts) });
  }

  private finish(chosen: ProposalDraft[] | undefined): void {
    if (this.finished) return;
    this.finished = true;
    this.done(chosen);
  }

  /** The panel was closed: nothing is filed. */
  override dispose(): void {
    this.finish(undefined);
    super.dispose();
  }
}

export type { ControllerEnvironment };
