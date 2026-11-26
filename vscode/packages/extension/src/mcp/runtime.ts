import type { McpService } from './McpService';

/** What the command handlers and the Overview need from the activator: the running service. Set by `activateMcp`, cleared on dispose. */
let current: McpService | undefined;
const listeners = new Set<() => void>();
let forwarding: { dispose(): unknown } | undefined;

export function setMcpService(service: McpService | undefined): void {
  forwarding?.dispose();
  current = service;
  forwarding = service?.onDidChangeClients(() => notify());
  notify();
}

function notify(): void {
  for (const listener of [...listeners]) listener();
}

export function mcpService(): McpService | undefined {
  return current;
}

/** Tells `listener` when the service appears, goes away, or sees a new agent. */
export function onMcpServiceChange(listener: () => void): { dispose(): void } {
  listeners.add(listener);
  return { dispose: () => void listeners.delete(listener) };
}
