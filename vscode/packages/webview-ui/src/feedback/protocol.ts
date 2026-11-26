import type { WithCommon } from '../protocol';

/** A proposal the implementation flow drafted, as the form shows it. */
export interface FeedbackDraftData {
  readonly index: number;
  /** `ideation-edit` changes the statement of the idea; `ideation-suggest` adds a question, assumption or the like. */
  readonly kind: 'ideation-edit' | 'ideation-suggest';
  readonly ideaId: string;
  /** For a suggestion, its type (`question`, `assumption`, ...). */
  readonly type: string;
  readonly label: string;
  readonly statement: string;
  readonly rationale: string;
}

export interface FeedbackState {
  readonly planId: string;
  readonly drafts: readonly FeedbackDraftData[];
}

/** What the person made of one draft: kept or dropped, with the text as edited. */
export interface FeedbackEdit {
  readonly index: number;
  readonly use: boolean;
  readonly label: string;
  readonly statement: string;
  readonly rationale: string;
}

export type FeedbackProtocol = WithCommon<{
  requests: {
    /** File the drafts the person kept. The panel closes. */
    submit: { params: { edits: readonly FeedbackEdit[] }; result: void };
    /** Close without filing anything. */
    cancel: { params: void; result: void };
  };
  events: { state: FeedbackState };
  notifications: Record<string, never>;
}>;
