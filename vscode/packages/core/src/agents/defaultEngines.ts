import type { AcadusWorkspace } from '../contracts';
import type { AgentEngine } from '../contracts/agents';

/** The engines of the extension, in the order the plugin registered them (AGT-14). */
export function defaultEngines(_workspace: AcadusWorkspace): AgentEngine[] {
  return [];
}
