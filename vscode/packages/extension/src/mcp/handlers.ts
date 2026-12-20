import * as vscode from 'vscode';
import type { AcadusWorkspace } from '@acadus/core';
import type { AcadusShell } from '../shell/AcadusShell';
import { runConnectAgents } from './connectFlow';
import { mcpService } from './runtime';
import { mcpResolver } from './vscodeMcp';

/** The workspace folder a command acts on: the only one, else the one the user picks. */
async function chooseWorkspace(shell: AcadusShell): Promise<AcadusWorkspace | undefined> {
  const list = shell.workspaces.listAll();
  if (list.length <= 1) return list[0];
  try {
    return mcpResolver(shell).resolve();
  } catch {
    return shell.platform.prompts.pick(
      list.map((w) => ({ value: w, label: w.name, description: w.root })),
      { title: 'Connect Agents', placeholder: 'Which project?' },
    );
  }
}

/** The commands `acadus.mcp.rotateToken` and `acadus.mcp.connectAgents` (decision L16). */
export const mcpHandlers = {
  'acadus.mcp.rotateToken': async (shell: AcadusShell): Promise<void> => {
    const service = mcpService();
    if (!service) {
      void vscode.window.showWarningMessage('The Acadus MCP server is not running in this window.');
      return;
    }
    const confirmed = await shell.platform.prompts.confirm({
      title: 'Rotate the MCP token',
      message:
        'Agents that are connected with the current token stop working until you run Connect Agents again.',
      level: 'danger',
      confirmLabel: 'Rotate',
    });
    if (!confirmed) return;
    const info = await service.rotateToken();
    if (!info) {
      void vscode.window.showWarningMessage('The Acadus MCP server is not running in this window.');
      return;
    }
    const answer = await shell.platform.prompts.notify({
      level: 'info',
      message: 'The MCP token was rotated. Connect Agents again to update Claude Code and Codex.',
      actions: [{ id: 'connect', label: 'Connect Agents' }],
    });
    if (answer === 'connect') await vscode.commands.executeCommand('acadus.mcp.connectAgents');
  },

  'acadus.mcp.connectAgents': async (shell: AcadusShell): Promise<void> => {
    const service = mcpService();
    await service?.start();
    const info = service?.info();
    if (!info) {
      void vscode.window.showWarningMessage(
        'The Acadus MCP server is not running in this window, so there is nothing to connect.',
      );
      return;
    }
    const workspace = await chooseWorkspace(shell);
    if (!workspace) {
      void vscode.window.showWarningMessage('Open a folder first.');
      return;
    }
    await runConnectAgents({
      workspace,
      info,
      copyToClipboard: (text) => Promise.resolve(vscode.env.clipboard.writeText(text)),
    });
  },
};
