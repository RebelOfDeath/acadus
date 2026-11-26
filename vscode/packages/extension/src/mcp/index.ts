import type * as vscode from 'vscode';
import type { AcadusShell } from '../shell/AcadusShell';
import { setMcpService } from './runtime';

/**
 * Starts the MCP server of the window once a folder with Acadus is tracked (decision L16), registers it for
 * VS Code's agents and publishes it for agent jobs. Nothing here runs during activation: the server and the
 * MCP SDK load after the first tracked folder, and the server stops with the extension host.
 */
export function activateMcp(shell: AcadusShell): vscode.Disposable {
  let disposed = false;
  let starting = false;
  let stop: (() => Promise<void>) | undefined;
  const subscriptions: vscode.Disposable[] = [];

  const startWhenTracked = (): void => {
    if (disposed || starting || stop || shell.workspaces.list().length === 0) return;
    starting = true;
    void import('./vscodeMcp')
      .then(async ({ createMcpService, registerDefinitionProvider }) => {
        if (disposed) return;
        const service = createMcpService(shell);
        const provider = registerDefinitionProvider(service);
        setMcpService(service);
        stop = async () => {
          provider.dispose();
          setMcpService(undefined);
          await service.dispose();
        };
        await service.start();
      })
      .catch((error: unknown) => {
        shell.log.warn(
          `The MCP server could not be set up: ${error instanceof Error ? error.message : String(error)}`,
        );
      })
      .finally(() => {
        starting = false;
      });
  };

  subscriptions.push(shell.workspaces.onDidChange(startWhenTracked));
  // A macrotask, so loading the server is never part of the time activate() measures.
  const first = setTimeout(startWhenTracked, 0);
  return {
    dispose: () => {
      disposed = true;
      clearTimeout(first);
      for (const subscription of subscriptions) subscription.dispose();
      void stop?.();
    },
  };
}
