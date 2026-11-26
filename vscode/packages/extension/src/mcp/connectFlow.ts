import {
  ACADUS_MCP_TOKEN_ENV,
  ACADUS_MCP_URL_ENV,
  resolveSettings,
  type AcadusWorkspace,
} from '@acadus/core';
import {
  ClaudeConfigError,
  exportLines,
  registerWithClaudeCode,
  registerWithCodex,
} from './connectAgents';
import type { McpServiceInfo } from './McpService';

export type AgentTarget = 'claude' | 'codex';

export interface ConnectResult {
  /** One line per agent that was asked for, as shown to the user. */
  readonly lines: string[];
  readonly claude?: 'registered' | 'unchanged' | 'failed';
  readonly codex?: 'registered' | 'failed';
}

/**
 * The Connect Agents command (parity item AGT-30, decision L16) for one project: asks which agents to
 * connect, registers the server with each, and tells the user what happened. Claude Code gets the local
 * scope entry of this project, Codex gets its global `mcp add` entry (so it is listed as a separate choice
 * that says so). Copilot and the other VS Code agents need no step: the provider registration is enough.
 */
export async function runConnectAgents(deps: {
  workspace: AcadusWorkspace;
  info: McpServiceInfo;
  /** Copies text to the clipboard; absent where the host has none. */
  copyToClipboard?: ((text: string) => Promise<void>) | undefined;
}): Promise<ConnectResult | undefined> {
  const { workspace, info } = deps;
  const { prompts, env, process, settings, log } = workspace.platform;
  const chosen = await prompts.pickMany<AgentTarget>(
    [
      {
        value: 'claude',
        label: 'Claude Code',
        description: 'this project',
        detail:
          "Adds the server at Claude Code's local scope: your private configuration for this folder, never a committed .mcp.json.",
        picked: true,
      },
      {
        value: 'codex',
        label: 'Codex',
        description: 'all projects',
        detail:
          "Adds an acadus server to Codex's config.toml. The token stays in the ACADUS_MCP_TOKEN variable.",
        picked: false,
      },
    ],
    { title: 'Connect Agents', placeholder: 'Choose the agents that get the Acadus tools' },
  );
  if (chosen === undefined || chosen.length === 0) return undefined;

  const resolved = resolveSettings((key) => settings.get(key));
  const lines: string[] = [];
  let claude: ConnectResult['claude'];
  let codex: ConnectResult['codex'];

  if (chosen.includes('claude')) {
    try {
      const result = await registerWithClaudeCode({
        env,
        projectRoot: workspace.root,
        url: info.url,
        token: info.token,
      });
      claude = result.changed ? 'registered' : 'unchanged';
      lines.push(
        result.changed
          ? `Claude Code: the acadus server is set for ${result.projectKey} in ${result.configPath}.`
          : 'Claude Code: the acadus server was already set for this project.',
      );
      if ((await process.findExecutable(resolved.claudeCliExecutable)) === undefined) {
        lines.push(
          `Claude Code was not found (${resolved.claudeCliExecutable}); the entry takes effect once it is installed.`,
        );
      }
    } catch (error) {
      claude = 'failed';
      const message =
        error instanceof ClaudeConfigError ? error.message : `Claude Code: ${String(error)}`;
      lines.push(message);
      log.warn(`Connect Agents (Claude Code): ${message}`);
    }
  }

  if (chosen.includes('codex')) {
    const result = await registerWithCodex({
      process,
      executable: resolved.codexExecutable,
      url: info.url,
      cwd: workspace.root,
      env: {},
    });
    codex = result.ok ? 'registered' : 'failed';
    lines.push(`Codex: ${result.message}`);
    if (result.ok) {
      lines.push(
        `Codex reads the token from ${ACADUS_MCP_TOKEN_ENV}: start it in a VS Code terminal of this window, or set ${ACADUS_MCP_URL_ENV} and ${ACADUS_MCP_TOKEN_ENV} where you start it:`,
        ...exportLines(info.url, env.platform),
      );
    }
  }

  const failed = claude === 'failed' || codex === 'failed';
  const copy = deps.copyToClipboard;
  void prompts
    .notify({
      level: failed ? 'warning' : 'info',
      message: `Connect Agents:\n${lines.join('\n')}`,
      actions: copy ? [{ id: 'copy-token', label: 'Copy Token' }] : [],
    })
    .then(async (answer) => {
      if (answer === 'copy-token' && copy) await copy(info.token);
    });
  log.info(`Connect Agents: ${lines.join(' | ')}`);
  return { lines, ...(claude ? { claude } : {}), ...(codex ? { codex } : {}) };
}
