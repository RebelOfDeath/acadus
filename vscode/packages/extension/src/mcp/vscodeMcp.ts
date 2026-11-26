import { createHash } from 'node:crypto';
import * as vscode from 'vscode';
import {
  TOOL_HANDLERS,
  TOOL_SPECS,
  Toolbox,
  ACADUS_MCP_TOKEN_ENV,
  ACADUS_MCP_URL_ENV,
} from '@acadus/core';
import type { AcadusShell } from '../shell/AcadusShell';
import { BRAVE_MODE_SETTING, readBraveMode } from './braveMode';
import { McpService, type McpStorage, type TerminalEnvironment } from './McpService';

/** Id of the provider in `contributes.mcpServerDefinitionProviders`. */
export const MCP_PROVIDER_ID = 'acadus.mcpServers';

/** A key for this window's folders, so two windows keep different ports and tokens. */
export function workspaceKey(): string {
  const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.toString()).sort();
  return createHash('sha256')
    .update(folders.join('|') || 'none')
    .digest('hex')
    .slice(0, 12);
}

function storageFor(context: vscode.ExtensionContext): McpStorage {
  const key = workspaceKey();
  return {
    port: () => context.workspaceState.get<number>('acadus.mcp.port'),
    setPort: (port) => Promise.resolve(context.workspaceState.update('acadus.mcp.port', port)),
    token: async () => (await context.secrets.get(`acadus.mcp.token:${key}`)) || undefined,
    setToken: (token) => Promise.resolve(context.secrets.store(`acadus.mcp.token:${key}`, token)),
  };
}

function terminalsFor(context: vscode.ExtensionContext): TerminalEnvironment {
  const collection = context.environmentVariableCollection;
  return {
    apply(url, token) {
      // Not persistent: a value from an earlier window must not come back after a reload.
      collection.persistent = false;
      collection.description =
        'Acadus MCP server address and token for agents started in this window';
      collection.replace(ACADUS_MCP_URL_ENV, url);
      collection.replace(ACADUS_MCP_TOKEN_ENV, token);
    },
    clear() {
      collection.delete(ACADUS_MCP_URL_ENV);
      collection.delete(ACADUS_MCP_TOKEN_ENV);
    },
  };
}

/** Whether brave mode is on, read from the user's settings at every confirmation. */
export function braveModeOn(): boolean {
  return readBraveMode(() =>
    vscode.workspace.getConfiguration().inspect<boolean>(BRAVE_MODE_SETTING),
  );
}

/** The service for this window: the 76 tools over the folders of the shell, published for agent jobs and terminals. */
export function createMcpService(shell: AcadusShell): McpService {
  const version = String((shell.context.extension.packageJSON as { version: string }).version);
  const toolbox = new Toolbox({
    specs: TOOL_SPECS,
    handlers: TOOL_HANDLERS,
    resolver: shell.resolver,
    braveMode: braveModeOn,
    log: shell.platform.log,
  });
  return new McpService({
    tools: toolbox,
    storage: storageFor(shell.context),
    endpoint: shell.platform.mcp,
    terminals: terminalsFor(shell.context),
    serverVersion: version,
    log: shell.platform.log,
  });
}

/**
 * Registers the server for VS Code's own agents (Copilot agent mode and others). The definition carries no
 * header when VS Code lists it; the token is added when VS Code resolves it to start the connection, so the
 * eager call never sees it. The version changes with every rotation, which makes VS Code connect again.
 */
export function registerDefinitionProvider(service: McpService): vscode.Disposable {
  const changed = new vscode.EventEmitter<void>();
  const subscription = service.onDidChange(() => changed.fire());
  const provider = vscode.lm.registerMcpServerDefinitionProvider(MCP_PROVIDER_ID, {
    onDidChangeMcpServerDefinitions: changed.event,
    provideMcpServerDefinitions: () => {
      const info = service.info();
      if (!info) return [];
      return [
        new vscode.McpHttpServerDefinition(
          'Acadus',
          vscode.Uri.parse(info.url),
          {},
          `${info.port}.${info.generation}`,
        ),
      ];
    },
    resolveMcpServerDefinition: (definition) => {
      const info = service.info();
      if (!info) return undefined;
      if (definition instanceof vscode.McpHttpServerDefinition) {
        definition.headers = { Authorization: `Bearer ${info.token}` };
      }
      return definition;
    },
  });
  return vscode.Disposable.from(changed, subscription, provider);
}
