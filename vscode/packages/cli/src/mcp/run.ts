import type { Readable, Writable } from 'node:stream';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { CliHost } from '../host';
import { createMcpServer } from './server';

export interface RunMcpOptions {
  /** The project folder calls act on when they name none. */
  projectDir: string;
  env: Readonly<Record<string, string | undefined>>;
  stdin: Readable;
  stdout: Writable;
  /** Logs go here. Stdout carries the protocol and nothing else. */
  stderr: Writable;
  homeDir?: string;
  version: string;
  /** Stops the server. */
  signal?: AbortSignal;
  /** Another transport than stdio, for tests. */
  transport?: Transport;
}

/**
 * Serve the tools of the IDE's MCP server that need no editor, over stdio. Two defaults differ from the IDE
 * because the client is a coding agent with its own approval step: brave mode is on (the client asked the
 * person before it called the tool; `ACADUS_MCP_BRAVE_MODE=false` turns it off, and the server then asks
 * through MCP elicitation when the client supports it) and prose rewrites are substitutions only (the agent
 * writes the prose; `ACADUS_AI_BACKEND=claude-cli` brings the model rewrites back).
 */
export async function runMcp(options: RunMcpOptions): Promise<void> {
  const host = new CliHost({
    projectDir: options.projectDir,
    env: options.env,
    output: options.stderr,
    interactive: false,
    modeDefaults: { 'acadus.mcp.braveMode': true, 'acadus.ai.backend': 'none' },
    ...(options.homeDir === undefined ? {} : { homeDir: options.homeDir }),
  });
  const { server, ask } = createMcpServer(host, { version: options.version });
  host.ask = ask;
  const transport = options.transport ?? new StdioServerTransport(options.stdin, options.stdout);
  const closed = new Promise<void>((resolve) => {
    server.onclose = resolve;
  });
  const stop = (): void => void server.close();
  options.stdin.once('end', stop);
  options.signal?.addEventListener('abort', stop, { once: true });
  try {
    await server.connect(transport);
    host.log.info(`acadus mcp ${options.version} ready for ${options.projectDir}`);
    await closed;
  } finally {
    options.stdin.off('end', stop);
    host.dispose();
  }
}
