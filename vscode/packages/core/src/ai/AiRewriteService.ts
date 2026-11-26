import { AcadusConfigKey } from '../config/AcadusConfig';
import { type AcadusWorkspace, type AiRewriteService, resolveSettings } from '../contracts';
import { AgentRoleResolver } from '../agents/AgentRoleResolver';
import { PromptTemplates, REWRITE_SYSTEM, type PromptTemplate } from '../agents/PromptTemplates';
import { AgentRole } from '../model/agents';
import { AgentJobRewriteBackend } from './AgentJobRewriteBackend';
import { AnchorProtector } from './AnchorProtector';
import { LatexRewriteProtectorKey, type ProtectedSentence } from './LatexRewriteProtector';
import type { RewriteBackend } from './RewriteBackend';
import { replaceFirst } from './RewriteReplyValidator';
import { SubstitutionBackend } from './SubstitutionBackend';

/** What `proposeRewrite` takes: the port's fields plus the two the propagation caller passes. */
export interface ProposeRewriteRequest {
  /** The text that quoted `oldValue` (the whole paragraph, in the propagation flow). */
  sentence: string;
  oldValue: string;
  newValue: string;
  isLaTeX?: boolean;
  /** The surrounding paragraph. Used only when `acadus.ai.context` is `paragraph`. */
  paragraph?: string | null;
  /** Lines describing the other tracked values in `sentence`. */
  valueContext?: string | null;
}

/** The title of the notice a degraded rewrite raises. Kotlin: `AcadusNotifications.notifyAiDegraded`. */
export const AI_DEGRADED_TITLE = 'Acadus AI rewrite degraded to substitution';

/**
 * Proposes a new wording for text that quoted a value which changed. Kotlin: `AiRewriteService`.
 *
 * The text is masked first (LaTeX spans, then Acadus anchors) so the model sees opaque tokens, the backend
 * is chosen, and the answer is validated and unmasked. A backend that cannot help degrades to plain
 * substitution of the value, and says why once per distinct reason.
 */
export class AiRewriteServiceImpl implements AiRewriteService {
  private readonly notifiedReasons = new Set<string>();
  private systemPrompt: Promise<PromptTemplate> | null = null;

  constructor(private readonly workspace: AcadusWorkspace) {}

  private loadSystemPrompt(): Promise<PromptTemplate> {
    this.systemPrompt ??= new PromptTemplates(this.workspace.platform.resources)
      .load(REWRITE_SYSTEM)
      .catch((error: unknown) => {
        this.systemPrompt = null;
        throw error;
      });
    return this.systemPrompt;
  }

  async proposeRewrite(request: ProposeRewriteRequest): Promise<string> {
    const { sentence, oldValue, newValue } = request;
    const log = this.workspace.platform.log;

    // Mask LaTeX commands when in a .tex context.
    let latexProtected: ProtectedSentence | null = null;
    const protector = request.isLaTeX ? this.latexProtector() : undefined;
    if (request.isLaTeX) {
      if (!protector) {
        // No protector registered: never send unmasked LaTeX to a model.
        this.notifyDegradedOnce('LaTeX protection is not available');
        return replaceFirst(sentence, oldValue, newValue);
      }
      latexProtected = protector.protect(sentence);
      if (latexProtected.isFullyMath) return replaceFirst(sentence, oldValue, newValue);
    }

    const textToMask = latexProtected?.masked ?? sentence;

    // Mask Acadus anchor comments so the model sees opaque sentinel tokens.
    const anchored = AnchorProtector.protect(textToMask);

    // R3: pass paragraph context when the configuration asks for it.
    let aiContext: string;
    try {
      aiContext = await this.workspace.get(AcadusConfigKey).aiContext();
    } catch {
      aiContext = 'sentence';
    }
    const context =
      request.paragraph !== undefined && request.paragraph !== null && aiContext === 'paragraph'
        ? request.paragraph
        : null;

    const backend = await this.resolvedBackend();
    const outcome = await backend.propose({
      maskedSentence: anchored.masked,
      oldValue,
      newValue,
      context,
      valueContext: request.valueContext ?? null,
    });

    let rewritten: string;
    if (outcome.kind === 'proposed') {
      log.info(
        `AI rewrite: ${backend.constructor.name} proposed a change (${oldValue} -> ${newValue})`,
      );
      rewritten = outcome.sentence;
    } else {
      log.info(
        `AI rewrite: ${backend.constructor.name} degraded to substitution: ${outcome.reason}`,
      );
      this.notifyDegradedOnce(outcome.reason);
      rewritten = outcome.sentence; // the substitution fallback is already applied inside the backend
    }

    // Restore anchor sentinels, then the LaTeX ones.
    const anchorRestored = AnchorProtector.restore(rewritten, anchored.spans);
    return latexProtected && protector
      ? protector.restore(anchorRestored, latexProtected.spans)
      : anchorRestored;
  }

  async isAvailable(): Promise<boolean> {
    return (await this.resolvedBackend()).isAvailable();
  }

  private latexProtector() {
    return this.workspace.tryGet(LatexRewriteProtectorKey);
  }

  /**
   * The backend to use. A provider in a config file wins over the `acadus.ai.backend` setting (see
   * {@link AgentRoleResolver.rewriteBackend}). Both `claude-cli` and `http` rewrite through `rewrite` jobs,
   * and the engine and model come from the role table. The Claude CLI path is checked here because it is a
   * plain setting; every other problem comes back from the engine when the job runs.
   */
  private async resolvedBackend(): Promise<RewriteBackend> {
    const resolver = new AgentRoleResolver(this.workspace);
    const backend = await resolver.rewriteBackend();
    if (backend !== 'http' && backend !== 'claude-cli') return new SubstitutionBackend();

    const config = this.workspace.get(AcadusConfigKey);
    const systemPrompt = await this.loadSystemPrompt();
    const { engineId } = await resolver.resolve(AgentRole.REWRITE);
    if (engineId === 'claude-cli') {
      const settings = resolveSettings((key) => this.workspace.platform.settings.get(key));
      const cliPath = await config.resolveClaudeCliPath(settings.claudeCliExecutable);
      const timeout = await orDefault(() => config.aiClaudeCliTimeoutSeconds(), 60);
      if (cliPath.trim() === '') {
        this.notifyDegradedOnce('claude CLI path not configured (check the Acadus agent settings)');
        return new SubstitutionBackend();
      }
      // The model comes from the `rewrite` role: its row in the settings, else the Claude CLI model.
      return new AgentJobRewriteBackend(this.workspace, systemPrompt, {
        timeoutSeconds: timeout,
        executable: cliPath,
      });
    }
    // The HTTP engine and any other engine report their own problems (a missing key or endpoint) when the
    // job runs, and the rewrite degrades to substitution with that message.
    return new AgentJobRewriteBackend(this.workspace, systemPrompt, {
      timeoutSeconds: await orDefault(() => config.aiRequestTimeoutSeconds(), 60),
      maxOutputTokens: await orDefault(() => config.aiMaxTokens(), 400),
    });
  }

  private notifyDegradedOnce(reason: string): void {
    if (this.notifiedReasons.has(reason)) return;
    this.notifiedReasons.add(reason);
    // Not awaited: an ignored notification can stay open for good.
    void this.workspace.platform.prompts
      .notify({ level: 'warning', message: AI_DEGRADED_TITLE, detail: reason })
      .catch(() => undefined);
  }
}

async function orDefault<T>(read: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await read();
  } catch {
    return fallback;
  }
}
