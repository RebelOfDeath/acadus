import type { AcadusWorkspace, ServiceRegistration } from '../contracts';
import { AgentEngineRegistryKey, AgentServiceKey, type AgentEngine } from '../contracts/agents';
import { AgentEngineRegistryImpl } from './AgentEngineRegistryImpl';
import { AgentServiceImpl, type AgentServiceOptions } from './AgentService';
import { defaultEngines } from './defaultEngines';

export interface AgentRegistrationOptions {
  /** The engines to install. Default: `claude-cli`, `openai-compatible`, `codex-cli`, in that order. */
  engines?: (workspace: AcadusWorkspace) => AgentEngine[];
  /** Options of the agent service, for tests. */
  service?: AgentServiceOptions;
}

/** Registers the engine registry and the agent service, with the engines the extension ships. */
export function createAgentRegistration(
  options: AgentRegistrationOptions = {},
): ServiceRegistration {
  const engines = options.engines ?? defaultEngines;
  return (registry) => {
    registry.register(
      AgentEngineRegistryKey,
      (workspace) => new AgentEngineRegistryImpl(engines(workspace)),
    );
    registry.register(
      AgentServiceKey,
      (workspace) => new AgentServiceImpl(workspace, options.service),
    );
  };
}

export const registerAgentServices: ServiceRegistration = createAgentRegistration();
