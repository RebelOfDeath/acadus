import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import { InvalidToolArgumentsError, UnknownToolError } from '@acadus/core';
import type { ToolSource } from './McpHttpServer';

/**
 * A protocol server for one request: `tools/list` answers with the table of tools as it is (names,
 * descriptions and input schemas of `tools/parity/mcp-tools.json`), `tools/call` runs the tool and passes
 * the abort of the client and its progress through. Failures a person or agent should read come back as
 * results with `isError`; a bad name or bad arguments are protocol errors.
 */
export function createProtocolServer(
  tools: ToolSource,
  version: string,
  log: (message: string) => void,
): Server {
  const server = new Server({ name: 'acadus', version }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: tools.list().map((spec) => ({
      name: spec.name,
      description: spec.description,
      inputSchema: {
        type: 'object' as const,
        properties: spec.inputSchema.properties,
        required: [...spec.inputSchema.required],
      },
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const { name, arguments: args, _meta } = request.params;
    const progressToken = _meta?.progressToken;
    let counter = 0;
    const progress =
      progressToken === undefined
        ? undefined
        : (step: { message?: string; detail?: string }): void => {
            counter += 1;
            const message = [step.message, step.detail].filter(Boolean).join(' ');
            void extra
              .sendNotification({
                method: 'notifications/progress',
                params: { progressToken, progress: counter, ...(message ? { message } : {}) },
              })
              .catch(() => undefined);
          };
    try {
      const outcome = await tools.call(name, args, {
        signal: extra.signal,
        ...(progress ? { progress } : {}),
      });
      return {
        content: [
          { type: 'text' as const, text: outcome.text },
          ...(outcome.images ?? []).map((image) => ({ type: 'image' as const, ...image })),
        ],
        ...(outcome.isError ? { isError: true } : {}),
      };
    } catch (error) {
      if (error instanceof UnknownToolError) {
        throw new McpError(ErrorCode.InvalidParams, error.message);
      }
      if (error instanceof InvalidToolArgumentsError) {
        throw new McpError(ErrorCode.InvalidParams, error.message);
      }
      log(
        `tool call ${name} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
      );
      throw error;
    }
  });
  return server;
}
