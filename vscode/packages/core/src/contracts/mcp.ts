import type { Event } from './cancellation';
import type { McpHttpServerConfig } from '../model/agents';

/**
 * The name the extension's MCP server goes by in every agent configuration. It fixes the prefix of tool
 * names in allow and deny lists (`mcp__acadus__acadus_status`), so it never changes.
 */
export const ACADUS_MCP_SERVER_NAME = 'acadus';

/** The prefix Claude Code puts before the name of every tool of the server. */
export const ACADUS_MCP_TOOL_PREFIX = `mcp__${ACADUS_MCP_SERVER_NAME}__`;

/** The variable that carries the bearer token into agent processes and integrated terminals. */
export const ACADUS_MCP_TOKEN_ENV = 'ACADUS_MCP_TOKEN';

/** The variable that carries the server address into integrated terminals. */
export const ACADUS_MCP_URL_ENV = 'ACADUS_MCP_URL';

/** The name an allow or deny list uses for tool `tool` of the server, for example `mcp__acadus__acadus_status`. */
export function acadusMcpToolName(tool: string): string {
  return `${ACADUS_MCP_TOOL_PREFIX}${tool}`;
}

/** Where the running server can be reached. */
export interface McpEndpointInfo {
  /** `http://127.0.0.1:<port>/mcp`. */
  readonly url: string;
  /** The bearer token. A secret: pass it through the environment, never in argv, a log or a file. */
  readonly token: string;
  /** Always {@link ACADUS_MCP_SERVER_NAME}. */
  readonly serverName: typeof ACADUS_MCP_SERVER_NAME;
}

/**
 * The extension's own MCP server, as the agent layer and Connect Agents see it. One per extension host,
 * shared by all workspace folders. The server (decision D4) listens on 127.0.0.1 with a per-window token;
 * its port and token survive a window reload, so configurations that were written stay valid.
 *
 * The agent layer asks this seam for what an implementation job needs instead of reading the settings or
 * the server's internals: the server entry for `AgentJob.mcp` and the variables for `AgentJob.env`.
 */
export interface McpEndpoint {
  /** The endpoint, or `undefined` while the server is not running (not started yet, stopped, or failed to bind). */
  current(): McpEndpointInfo | undefined;
  /** Fires when the endpoint appears, changes (a rotated token, a new port) or goes away. */
  readonly onDidChange: Event<McpEndpointInfo | undefined>;
  /**
   * The server entry for an agent job: HTTP, named `acadus`, with the header
   * `Authorization: Bearer ${ACADUS_MCP_TOKEN}`. `undefined` while the server is not running.
   */
  serverConfig(): McpHttpServerConfig | undefined;
  /** The variables a child process needs for {@link serverConfig} to work: `ACADUS_MCP_TOKEN` and `ACADUS_MCP_URL`. Empty while the server is not running. */
  environment(): Record<string, string>;
}

const ENV_REFERENCE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/** The names of the environment variables a text refers to as `${NAME}`, in order, without repeats. */
export function envReferences(text: string): string[] {
  const names: string[] = [];
  for (const match of text.matchAll(ENV_REFERENCE)) {
    const name = match[1];
    if (name !== undefined && !names.includes(name)) names.push(name);
  }
  return names;
}

/**
 * Replace each `${NAME}` with the value in `env`. A name that is not set stays as it is, so the missing
 * variable shows in the result instead of silently becoming an empty string.
 */
export function expandEnvReferences(
  text: string,
  env: Readonly<Record<string, string | undefined>>,
): string {
  return text.replace(ENV_REFERENCE, (whole, name: string) => env[name] ?? whole);
}

/**
 * The variable a bearer header refers to: for `Authorization: Bearer ${ACADUS_MCP_TOKEN}` it is
 * `ACADUS_MCP_TOKEN`. `undefined` when there is no such header or it does not consist of exactly one
 * reference. Engines that take a variable name instead of a header (Codex) use this.
 */
export function bearerTokenEnvVar(
  headers: Readonly<Record<string, string>> | undefined,
): string | undefined {
  if (!headers) return undefined;
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() !== 'authorization') continue;
    const match = /^Bearer \$\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(value.trim());
    if (match) return match[1];
  }
  return undefined;
}
