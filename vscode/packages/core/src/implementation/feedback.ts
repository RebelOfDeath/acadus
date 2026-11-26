import type { Operation } from '../contracts/progress';
import { NO_OPERATION } from '../contracts/progress';
import { serviceKey } from '../contracts/workspace';
import type { Plan } from '../model/implementation';
import { ideaRefShort } from '../model/implementation';
import { ImplementationError } from './errors';
import { fileEdit, fileSuggestion } from './ideas';
import type { ImplementationKb } from './seams';
import type { ImplementationSummary } from './summary';

/** The two kinds of proposal acadus-kb takes from the flow. Kotlin: `DraftKind` (the `wire` values). */
export type DraftKind = 'ideation-edit' | 'ideation-suggest';

/**
 * A proposal for the knowledge base that the flow drafted from an implementation's summary. A person reads
 * each one, edits or drops it, and only then does {@link FeedbackService.file} send it. Kotlin: `ProposalDraft`.
 */
export interface ProposalDraft {
  kind: DraftKind;
  ideaId: string;
  /** For a suggestion: the type (question, idea, hypothesis, assumption or decision). */
  type: string;
  /** For a suggestion: the title. */
  label: string;
  /** For an edit: the new statement of the idea. For a suggestion: the statement of the new item. */
  statement: string;
  rationale: string;
}

export const FeedbackServiceKey = serviceKey<FeedbackService>('acadus.implementation.feedback');

export interface FiledProposal {
  draft: ProposalDraft;
  id: string;
}

function shorten(text: string, max: number): string {
  const line = (text.split(/\r\n|\n|\r/)[0] ?? '').trim();
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}...`;
}

/**
 * What changed becomes one `ideation-edit` when the agent proposed a new statement (the rationale lists the
 * assumptions that changed and the deviations). Without a new statement, each changed assumption becomes an
 * `ideation-suggest` of type `assumption`. Each thing that was hard becomes an `ideation-suggest` of type
 * `question`. Nothing is filed here. Kotlin: `FeedbackService.draft`.
 */
export function draftProposals(plan: Plan, summary: ImplementationSummary): ProposalDraft[] {
  const drafts: ProposalDraft[] = [];
  const ideaRef = ideaRefShort(plan.idea);
  const implemented = `Implementing plan ${plan.id} for ${ideaRef}`;
  if (summary.revisedStatement.trim().length > 0) {
    const why = [
      `${implemented} changed what we know.`,
      ...summary.assumptionsChanged.map((a) => `Assumption changed: ${a}`),
      ...summary.deviations.map((d) => `Deviation from the plan: ${d}`),
    ].join(' ');
    drafts.push({
      kind: 'ideation-edit',
      ideaId: plan.idea.idea,
      type: '',
      label: '',
      statement: summary.revisedStatement,
      rationale: why,
    });
  } else {
    for (const assumption of summary.assumptionsChanged) {
      drafts.push({
        kind: 'ideation-suggest',
        ideaId: plan.idea.idea,
        type: 'assumption',
        label: shorten(assumption, 80),
        statement: assumption,
        rationale: `${implemented} showed this assumption differs from what the idea took for granted.`,
      });
    }
  }
  for (const hard of summary.hard) {
    drafts.push({
      kind: 'ideation-suggest',
      ideaId: plan.idea.idea,
      type: 'question',
      label: shorten(hard, 80),
      statement: hard,
      rationale: `${implemented} found this hard; it may be worth recording as an open question.`,
    });
  }
  return drafts;
}

/**
 * Drafts proposals from a summary and files confirmed ones through acadus-kb (`ideation suggest`,
 * `ideation propose-edit`). Kotlin: `FeedbackService`.
 */
export class FeedbackService {
  constructor(
    private readonly kb: ImplementationKb,
    private readonly gitEmail: () => Promise<string>,
  ) {}

  draft(plan: Plan, summary: ImplementationSummary): ProposalDraft[] {
    return draftProposals(plan, summary);
  }

  /**
   * Files `drafts` (the ones a person confirmed) and returns the proposal ids acadus-kb gave. A draft acadus-kb
   * says it did not file has no id and is left out. A refusal stops the filing and names the draft; the ones
   * already filed stay filed.
   */
  async file(
    drafts: readonly ProposalDraft[],
    operation: Operation = NO_OPERATION,
  ): Promise<FiledProposal[]> {
    const filed: FiledProposal[] = [];
    for (const draft of drafts) {
      const result =
        draft.kind === 'ideation-edit'
          ? await fileEdit(
              this.kb,
              this.gitEmail,
              { ideaId: draft.ideaId, statement: draft.statement, rationale: draft.rationale },
              operation,
            )
          : await fileSuggestion(
              this.kb,
              this.gitEmail,
              {
                type: draft.type.trim().length > 0 ? draft.type : 'question',
                title: draft.label,
                statement: draft.statement,
                rationale: draft.rationale,
              },
              operation,
            );
      if (!result.ok) {
        const name = draft.label.trim().length > 0 ? draft.label : draft.ideaId;
        throw new ImplementationError(
          `Filing the proposal '${name}' failed: ${result.failureMessage}`,
        );
      }
      const id = result.json?.['proposal'];
      const accepted = result.json?.['filed'] !== false && result.json?.['filed'] !== 'false';
      if (typeof id === 'string' && accepted) filed.push({ draft, id });
    }
    return filed;
  }
}
