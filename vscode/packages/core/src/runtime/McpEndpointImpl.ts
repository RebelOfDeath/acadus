import {
  ACADUS_MCP_SERVER_NAME,
  ACADUS_MCP_TOKEN_ENV,
  ACADUS_MCP_URL_ENV,
  type Event,
  type McpEndpoint,
  type McpEndpointInfo,
} from '../contracts';
import type { McpHttpServerConfig } from '../model/agents';
import { Emitter } from './Emitter';

function toInfo(parts: { url: string; token: string }): McpEndpointInfo {
  return { url: parts.url, token: parts.token, serverName: ACADUS_MCP_SERVER_NAME };
}

/**
 * A settable {@link McpEndpoint}. The MCP host calls `set` when the server starts, rotates its token or
 * stops (`set(undefined)`); the agent layer reads it. Tests use it as the fake.
 */
export class McpEndpointImpl implements McpEndpoint {
  private info: McpEndpointInfo | undefined;
  private readonly emitter = new Emitter<McpEndpointInfo | undefined>();

  readonly onDidChange: Event<McpEndpointInfo | undefined> = this.emitter.event;

  constructor(initial?: { url: string; token: string }) {
    if (initial) this.info = toInfo(initial);
  }

  /** Publish a new endpoint, or `undefined` when the server stopped. Fires `onDidChange` only on a real change. */
  set(next: { url: string; token: string } | undefined): void {
    const info = next ? toInfo(next) : undefined;
    if (info?.url === this.info?.url && info?.token === this.info?.token) return;
    this.info = info;
    this.emitter.fire(info);
  }

  current(): McpEndpointInfo | undefined {
    return this.info;
  }

  serverConfig(): McpHttpServerConfig | undefined {
    if (!this.info) return undefined;
    return {
      type: 'http',
      name: ACADUS_MCP_SERVER_NAME,
      url: this.info.url,
      headers: { Authorization: `Bearer \${${ACADUS_MCP_TOKEN_ENV}}` },
    };
  }

  environment(): Record<string, string> {
    if (!this.info) return {};
    return { [ACADUS_MCP_TOKEN_ENV]: this.info.token, [ACADUS_MCP_URL_ENV]: this.info.url };
  }
}
