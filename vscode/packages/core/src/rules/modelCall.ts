import { AgentRoleResolver } from '../agents/AgentRoleResolver';
import { PromptTemplates } from '../agents/PromptTemplates';
import { AcadusConfigKey } from '../config/AcadusConfig';
import { AgentServiceKey } from '../contracts/agents';
import { ToolError } from '../contracts/errors';
import type { Operation } from '../contracts/progress';
import { resolveSettings } from '../contracts/resolveSettings';
import type { AcadusWorkspace } from '../contracts/workspace';
import type { AgentResult } from '../model/agents';

const CALL_TIMEOUT_MS = 300_000;
const MAX_OUTPUT_TOKENS = 8000;

export const AI_OFF =
  'The AI backend is set to none, so no text is sent to a model. Choose a backend in the settings, or edit the text by hand.';

export type ModelCall = (prompt: string, operation: Operation) => Promise<AgentResult>;

/** Whether the person lets Acadus send text to a model. */
export async function modelAllowed(workspace: AcadusWorkspace): Promise<boolean> {
  return (await new AgentRoleResolver(workspace).rewriteBackend()) !== 'none';
}

/**
 * A function that sends one message of `role` with the system prompt `templateId` and wants JSON for `schema`.
 * Throws when the person switched the AI features off. Kotlin: `engine/rules/ModelCall.kt`.
 */
export async function modelCall(
  workspace: AcadusWorkspace,
  options: { role: string; templateId: string; schema: string },
): Promise<ModelCall> {
  if (!(await modelAllowed(workspace))) throw new ToolError(AI_OFF);
  const template = await new PromptTemplates(workspace.platform.resources).load(options.templateId);
  const { engineId } = await new AgentRoleResolver(workspace).resolve(options.role);
  const settings = resolveSettings((key) => workspace.platform.settings.get(key));
  const executable =
    engineId === 'claude-cli'
      ? await workspace.get(AcadusConfigKey).resolveClaudeCliPath(settings.claudeCliExecutable)
      : null;
  return (prompt, operation) =>
    workspace.get(AgentServiceKey).run(
      {
        role: options.role,
        kind: 'completion',
        prompt,
        systemPrompt: template.text,
        promptTemplate: template.ref,
        output: { type: 'json-schema', schema: options.schema },
        limits: { timeoutMs: CALL_TIMEOUT_MS, maxOutputTokens: MAX_OUTPUT_TOKENS },
        effort: 'medium',
        executable,
      },
      operation,
    );
}
