import { lazyHandlers } from '../commands/CommandRegistry';
import { activateMcp } from '../mcp';
import type { AcadusShell } from '../shell/AcadusShell';
import type { Area } from '../shell/areas';

/** The MCP server of the window, started once a folder with Acadus is tracked, and its two commands (E7). */
export const area: Area = {
  features: [activateMcp],
  handlers: [
    lazyHandlers<AcadusShell>(
      ['acadus.mcp.rotateToken', 'acadus.mcp.connectAgents'],
      async () => (await import('../mcp/handlers')).mcpHandlers,
    ),
  ],
};
