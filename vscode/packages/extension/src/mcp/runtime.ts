import type { McpService } from './McpService';

/** What the command handlers need from the activator: the running service. Set by `activateMcp`, cleared on dispose. */
let current: McpService | undefined;

export function setMcpService(service: McpService | undefined): void {
  current = service;
}

export function mcpService(): McpService | undefined {
  return current;
}
