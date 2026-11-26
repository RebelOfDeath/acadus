import type { AcadusWorkspace } from '../contracts';
import type { AgentEngine } from '../contracts/agents';
import { ClaudeCliEngine } from './claudecli/ClaudeCliEngine';
import { CodexCliEngine } from './codexcli/CodexCliEngine';
import { OpenAiCompatibleEngine } from './openai/OpenAiCompatibleEngine';

/** The engines of the extension, in the order the plugin registered them (AGT-14). */
export function defaultEngines(workspace: AcadusWorkspace): AgentEngine[] {
  return [
    new ClaudeCliEngine(workspace),
    new OpenAiCompatibleEngine(workspace),
    new CodexCliEngine(workspace),
  ];
}
