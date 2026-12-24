import { TEXT_WORDING_SYSTEM } from '../agents/PromptTemplates';
import { NO_OPERATION, type Operation } from '../contracts/progress';
import { type AcadusWorkspace, serviceKey } from '../contracts/workspace';
import { projectRelative } from '../latex/paths';
import { TexFilesKey } from '../latex/TexFiles';
import { AgentRole } from '../model/agents';
import type { ProposedRewrite } from '../model/propagation';
import { checkRules } from './checkRules';
import { modelCall } from './modelCall';
import { parseRule, RuleSyntaxError } from './parseRule';
import { findRules, normalizeSentence } from './sentences';
import { lineAt, type LocatedRule, TextRuleServiceKey } from './TextRuleService';
import {
  rewordingOf,
  type SentenceToReword,
  sentencesToReword,
  WORDING_BATCH,
  WORDING_SCHEMA,
  wordingMessage,
  type WordingReply,
} from './wording';

export interface SuggestedWording {
  /**
   * One per sentence, with its rules. Within a file the last one comes first, so that applying one leaves the
   * place of the next as it was.
   */
  readonly rewrites: readonly ProposedRewrite[];
  /** Sentences with a broken rule that got no proposal, as `file:line: why`. */
  readonly failures: readonly string[];
  readonly calls: number;
}

/**
 * Suggests new wording for sentences whose claims the values contradict, about 15 sentences in a model call. The
 * proposal replaces the sentence together with its broken rules, and the values make every rule in it true. A person
 * decides on each one. Kotlin: `engine/rules/WordingService.kt`.
 */
export class WordingService {
  constructor(private readonly workspace: AcadusWorkspace) {}

  /** Proposals for the broken rules that `select` picks, or for all of them. */
  async suggest(
    select: (rule: LocatedRule) => boolean = () => true,
    operation: Operation = NO_OPERATION,
  ): Promise<SuggestedWording> {
    const context = await this.workspace.get(TextRuleServiceKey).context();
    const items: { file: string; line: number; item: SentenceToReword }[] = [];
    for (const path of await this.workspace.get(TexFilesKey).all()) {
      const text = await this.workspace.platform.documents.readText(path).catch(() => '');
      if (!text.includes('acadus:holds')) continue;
      const file = projectRelative(this.workspace, path);
      const found = sentencesToReword(text, checkRules(text, context), (rule) =>
        select({ ...rule, file, line: lineAt(text, rule.comment.commentStart) }),
      );
      items.push(
        ...found.reverse().map((item) => ({ file, line: lineAt(text, item.sentence.start), item })),
      );
    }
    if (items.length === 0) return { rewrites: [], failures: [], calls: 0 };

    const call = await modelCall(this.workspace, {
      role: AgentRole.REWRITE,
      templateId: TEXT_WORDING_SYSTEM,
      schema: WORDING_SCHEMA,
    });
    const rewrites: ProposedRewrite[] = [];
    const failures: string[] = [];
    let calls = 0;
    for (let from = 0; from < items.length; from += WORDING_BATCH) {
      if (operation.token.isCancellationRequested) break;
      const batch = items.slice(from, from + WORDING_BATCH);
      operation.progress.report({
        message: `Rewording ${items.length} sentence${items.length === 1 ? '' : 's'}`,
      });
      calls++;
      const message = wordingMessage(
        batch.map(({ item }) => item),
        context.ids ?? [],
        context.lookup,
      );
      const result = await call(message, operation);
      if (operation.token.isCancellationRequested) break;
      if (result.status !== 'succeeded') {
        const why = result.error?.trim() || 'The model call failed.';
        failures.push(...batch.map(({ file, line }) => `${file}:${line}: ${why}`));
        continue;
      }
      const reply = (result.parsed as unknown as { rewrites: WordingReply[] }).rewrites;
      batch.forEach(({ file, line, item }, i) => {
        const answer = reply.find((entry) => entry.sentence === i + 1);
        const reworded = rewordingOf(item, answer, context);
        if ('reason' in reworded) {
          failures.push(`${file}:${line}: ${reworded.reason}`);
          return;
        }
        const ids = item.rules.filter((rule) => rule.state === 'broken').flatMap((r) => r.ids);
        rewrites.push({
          binding: {
            artifactId: ids[0] ?? '',
            manuscriptPath: file,
            startOffset: item.start,
            endOffset: item.end,
            kind: 'value',
          },
          originalSentence: item.text,
          proposedSentence: reworded.text,
          manuscriptPath: file,
          sentenceStartOffset: item.start,
          sentenceEndOffset: item.end,
        });
      });
    }
    return { rewrites, failures, calls };
  }

  /**
   * Record the rules of a proposal as accepted, after a person approved it and it was written. They saw the sentence
   * and its rules side by side. Does nothing for a rewrite without rules.
   */
  async acceptRulesOf(rewrite: ProposedRewrite): Promise<void> {
    const approved = findRules(rewrite.proposedSentence).flatMap((comment) => {
      if (!comment.sentence) return [];
      try {
        const { canonical } = parseRule(comment.rule);
        return [{ canonical, sentence: normalizeSentence(comment.sentence.text) }];
      } catch (error) {
        if (error instanceof RuleSyntaxError) return [];
        throw error;
      }
    });
    if (approved.length === 0) return;
    await this.workspace
      .get(TextRuleServiceKey)
      .accept((rule) =>
        approved.some(
          (a) =>
            rule.file === rewrite.manuscriptPath &&
            rule.canonical === a.canonical &&
            rule.comment.sentence !== undefined &&
            normalizeSentence(rule.comment.sentence.text) === a.sentence,
        ),
      );
  }
}

export const WordingServiceKey = serviceKey<WordingService>('acadus.wording');
