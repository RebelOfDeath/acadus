import * as fs from 'node:fs';
import * as path from 'node:path';

export const SERVER_NAME = 'acadus';
export const TOKEN_ENV = 'ACADUS_MCP_TOKEN';
export const URL_ENV = 'ACADUS_MCP_URL';

export interface ServerInfo {
  url: string;
  token: string;
}

/** Writes a file readable only by the user (the token is inside, or the config names it). */
function writePrivate(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode: 0o600 });
}

/**
 * Claude Code project config with the secret and the port left out: both come from the environment the
 * extension puts into its integrated terminals. Safe to commit.
 */
export function claudeProjectConfigWithEnv(): object {
  return {
    mcpServers: {
      [SERVER_NAME]: {
        type: 'http',
        url: `\${${URL_ENV}}`,
        headers: { Authorization: `Bearer \${${TOKEN_ENV}}` }
      }
    }
  };
}

/** Claude Code project config with literal values: needs rewriting whenever the port or token changes. Never commit. */
export function claudeProjectConfigLiteral(info: ServerInfo): object {
  return {
    mcpServers: {
      [SERVER_NAME]: { type: 'http', url: info.url, headers: { Authorization: `Bearer ${info.token}` } }
    }
  };
}

/** The JSON for `claude --mcp-config <file>`: same shape as .mcp.json, for jobs the extension launches. */
export const claudeJobConfig = claudeProjectConfigWithEnv;

/** CODEX_HOME/config.toml: the token stays in the environment (`bearer_token_env_var`), the file has the URL only. */
export function codexConfigToml(info: ServerInfo): string {
  return [
    `[mcp_servers.${SERVER_NAME}]`,
    `url = ${JSON.stringify(info.url)}`,
    `bearer_token_env_var = ${JSON.stringify(TOKEN_ENV)}`,
    ''
  ].join('\n');
}

/** `-c` overrides for `codex exec`, the way CodexCliEngine.mcpOverrides builds them today, plus the token variable. */
export function codexExecOverrides(info: ServerInfo): string[] {
  return ['-c', `mcp_servers.${SERVER_NAME}.url=${JSON.stringify(info.url)}`, '-c', `mcp_servers.${SERVER_NAME}.bearer_token_env_var=${JSON.stringify(TOKEN_ENV)}`];
}

/** Writes every config the spike verifies into [dir]. Temp directories only. */
export function writeAgentConfigs(dir: string, info: ServerInfo): void {
  writePrivate(path.join(dir, 'claude-env', '.mcp.json'), JSON.stringify(claudeProjectConfigWithEnv(), null, 2));
  writePrivate(path.join(dir, 'claude-literal', '.mcp.json'), JSON.stringify(claudeProjectConfigLiteral(info), null, 2));
  writePrivate(path.join(dir, 'claude-job.json'), JSON.stringify(claudeJobConfig(), null, 2));
  writePrivate(path.join(dir, 'codex-home', 'config.toml'), codexConfigToml(info));
  // Claude Code asks before using servers from a project .mcp.json; pre-approve them in the scratch directory only.
  for (const sub of ['claude-env', 'claude-literal']) {
    writePrivate(path.join(dir, sub, '.claude', 'settings.local.json'), JSON.stringify({ enableAllProjectMcpServers: true }));
  }
}
