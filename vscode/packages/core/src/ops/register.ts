import type { ServiceRegistration } from '../contracts/workspace';
import { McpSession, McpSessionKey } from './McpSession';

/** Registers the per-folder session state of the MCP tools (workstream E7). */
export const registerOpsServices: ServiceRegistration = (registry) => {
  registry.register(McpSessionKey, () => new McpSession());
};
