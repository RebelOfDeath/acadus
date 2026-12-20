import type * as vscode from 'vscode';
import type { AcadusShell } from '../shell/AcadusShell';
import { setMcpService } from './runtime';

/**
 * Starts the MCP server of the window as soon as the extension is active (decisions L16 and L21), also when no
 * folder has a manifest, so an agent can run `acadus_initialize_project`. It registers the server for
 * VS Code's agents and publishes it for agent jobs. Nothing here runs during activation: the server and the
 * MCP SDK load after activation, and the server stops with the extension host.
 */
export function activateMcp(shell: AcadusShell): vscode.Disposable {
  let disposed = false;
  let starting = false;
  let stop: (() => Promise<void>) | undefined;
  const subscriptions: vscode.Disposable[] = [];

  const startWhenTracked = (): void => {
    if (disposed || starting || stop) return;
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
