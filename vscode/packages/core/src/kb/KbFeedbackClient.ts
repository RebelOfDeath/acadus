import { NO_OPERATION, type Operation, serviceKey } from '../contracts';
import type { KbCliResult } from './AcadusKbCli';
import { KnowledgeBaseError } from './errors';
import type { KnowledgeBaseService } from './KnowledgeBaseService';

/** What acadus-kb said about a proposal it was asked to file. */
export type KbProposalOutcome =
  /** Filed: the proposal's id, for a person to accept or drop. */
  | { readonly filed: true; readonly id: string }
  /** acadus-kb did not file it (it was dropped before, or it said `filed: false`). `note` is its explanation, when it gave one. */
  | { readonly filed: false; readonly note: string | undefined };

/**
 * Files proposals into the knowledge base for a person to accept or drop (`ideation-edit` and
 * `ideation-suggest`). Workstream C8's feedback step uses it: it never creates or changes an idea, and a
 * refusal is a {@link KnowledgeBaseError} with a message naming the proposal.
 */
export interface KbFeedbackClient {
  /** `acadus-kb ideation propose-edit IDEA`: a new statement for the idea, with the reason. */
  fileEdit(
    ideaId: string,
    statement: string,
    rationale: string,
    operation?: Operation,
  ): Promise<KbProposalOutcome>;
  /** `acadus-kb ideation suggest`: a new question, idea, hypothesis, assumption or decision, with the reason. */
  fileSuggestion(
    type: string,
    title: string,
    statement: string,
    rationale: string,
    operation?: Operation,
  ): Promise<KbProposalOutcome>;
}

export const KbFeedbackClientKey = serviceKey<KbFeedbackClient>('acadus.kbFeedback');

function outcomeOf(result: KbCliResult, label: string): KbProposalOutcome {
  if (!result.ok) {
    throw new KnowledgeBaseError(
      `Filing the proposal '${label}' failed: ${result.failureMessage()}`,
    );
  }
  const id = result.string('proposal');
  const filed = result.string('filed') !== 'false';
  return id !== undefined && filed
    ? { filed: true, id }
    : { filed: false, note: result.string('note') };
}

/**
 * {@link KbFeedbackClient} over the acadus-kb CLI, as the Kotlin implementation flow files feedback
 * (`FeedbackService.file`). When acadus-kb answers "who is acting?" the project's git `user.email` is passed
 * as `--user` and the command is repeated; with no such email the refusal is reported.
 */
export class CliKbFeedbackClient implements KbFeedbackClient {
  constructor(private readonly kb: Pick<KnowledgeBaseService, 'fileEdit' | 'fileSuggestion'>) {}

  async fileEdit(
    ideaId: string,
    statement: string,
    rationale: string,
    operation: Operation = NO_OPERATION,
  ): Promise<KbProposalOutcome> {
    return outcomeOf(await this.kb.fileEdit(ideaId, statement, rationale, operation), ideaId);
  }

  async fileSuggestion(
    type: string,
    title: string,
    statement: string,
    rationale: string,
    operation: Operation = NO_OPERATION,
  ): Promise<KbProposalOutcome> {
    const result = await this.kb.fileSuggestion(
      type.trim() === '' ? 'question' : type,
      title,
      statement,
      rationale,
      operation,
    );
    return outcomeOf(result, title);
  }
}
