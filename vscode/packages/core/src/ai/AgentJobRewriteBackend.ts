import { AgentServiceKey } from '../contracts/agents';
import type { AcadusWorkspace } from '../contracts';
import type { PromptTemplate } from '../agents/PromptTemplates';
import { AgentRole } from '../model/agents';
import type { RewriteBackend, RewriteOutcome } from './RewriteBackend';
import { RewriteReplyValidator } from './RewriteReplyValidator';

/**
 * Rewrite backend that submits each rewrite as a `rewrite` completion job to the agent service, so rewrites
 * run on whichever engine and model the `rewrite` role names: the Claude Code CLI, the OpenAI-compatible
 * HTTP engine, or any other engine that does completions. Kotlin: `AgentJobRewriteBackend`.
 *
 * `executable` is the program path for a CLI engine when the AI settings hold one more specific than the
 * engine's own setting. `maxOutputTokens` caps the reply for engines that call a model API.
 */
export class AgentJobRewriteBackend implements RewriteBackend {
  constructor(
    private readonly workspace: AcadusWorkspace,
    private readonly systemPrompt: PromptTemplate,
    private readonly options: {
      timeoutSeconds?: number;
      executable?: string | null;
      maxOutputTokens?: number | null;
    } = {},
  ) {}

  isAvailable(): Promise<boolean> {
    return Promise.resolve(true);
  }

  /** The user message of a rewrite job: byte-identical to the one the plugin builds. */
  static userMessage(request: {
    maskedSentence: string;
    oldValue: string;
    newValue: string;
    context?: string | null;
    valueContext?: string | null;
  }): string {
    const lines: string[] = [];
    if (request.valueContext && request.valueContext.trim() !== '') {
      lines.push('Other tracked values referenced in this text:', request.valueContext, '');
    }
    // R3: include paragraph context read-only when provided
    if (request.context && request.context.trim() !== '') {
      lines.push(`Surrounding paragraph (read-only context): ${request.context}`, '');
    }
    lines.push(
      `Original sentence: ${request.maskedSentence}`,
      `Old value: ${request.oldValue}`,
      `New value: ${request.newValue}`,
    );
    return `${lines.join('\n')}\nRewrite the sentence.`;
  }

  async propose(request: {
    maskedSentence: string;
    oldValue: string;
    newValue: string;
    context?: string | null;
    valueContext?: string | null;
  }): Promise<RewriteOutcome> {
    const { maskedSentence, oldValue, newValue } = request;
    const timeoutSeconds = this.options.timeoutSeconds ?? 60;
    try {
      // A completion job runs with no tools: this is a pure text-rewrite task, not a coding session.
      const result = await this.workspace.get(AgentServiceKey).run({
        role: AgentRole.REWRITE,
        kind: 'completion',
        prompt: AgentJobRewriteBackend.userMessage(request),
        systemPrompt: this.systemPrompt.text,
        promptTemplate: this.systemPrompt.ref,
        limits: {
          timeoutMs: timeoutSeconds * 1000,
          maxOutputTokens: this.options.maxOutputTokens ?? null,
        },
        effort: 'low',
        executable: this.options.executable ?? null,
      });
      switch (result.status) {
        case 'succeeded':
          return RewriteReplyValidator.validate(result.text, maskedSentence, oldValue, newValue);
        case 'timed_out':
          return RewriteReplyValidator.degrade(
            maskedSentence,
            oldValue,
            newValue,
            nonBlank(result.error) ?? 'the rewrite timed out',
          );
        default:
          return RewriteReplyValidator.degrade(
            maskedSentence,
            oldValue,
            newValue,
            nonBlank(result.error) ?? 'the rewrite request failed',
          );
      }
    } catch (error) {
      this.workspace.platform.log.warn(
        `Rewrite job failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      const message = error instanceof Error ? error.message : '';
      return RewriteReplyValidator.degrade(
        maskedSentence,
        oldValue,
        newValue,
        message === '' ? 'request failed' : message,
      );
    }
  }
}

function nonBlank(text: string | null | undefined): string | null {
  return text !== null && text !== undefined && text.trim() !== '' ? text : null;
}
