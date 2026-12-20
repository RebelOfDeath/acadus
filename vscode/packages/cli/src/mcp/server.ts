import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import {
  InvalidToolArgumentsError,
  SettingsOps,
  str,
  TOOL_HANDLERS,
  ToolError,
  Toolbox,
  type ToolHandlers,
  UnknownToolError,
} from '@acadus/core';
import type { CliHost } from '../host';
import { preparingHandlers } from '../tools';
import { servedSpecs } from './tools';

/** Ask the person behind the client a yes or no question, when the client can show one (MCP elicitation). */
export type Asker = (title: string, message: string) => Promise<boolean>;

/** The asker of a server: an elicitation request when the client announced support, else "no". */
export function elicitationAsker(server: Server): Asker {
  return async (title, message) => {
    if (!server.getClientCapabilities()?.elicitation) return false;
    try {
      const answer = await server.elicitInput({
        message: `${title}\n\n${message}`,
        requestedSchema: { type: 'object', properties: {} },
      });
      return answer.action === 'accept';
    } catch {
      return false;
    }
  };
}

/**
 * The handlers of the IDE's server with one change. Brave mode skips the question before an agent runs code,
 * because here the client has already asked the person to allow the call. Changing a setting that chooses
 * which program Acadus runs stays a question to the person in every mode: an agent that could change it
 * could run any program.
 */
function handlersWith(ask: () => Asker): ToolHandlers {
  const original = TOOL_HANDLERS['acadus_update_setting'];
  return {
    ...TOOL_HANDLERS,
    async acadus_update_setting(context, args) {
      const key = str(args, 'key');
      const info = new SettingsOps(context.workspace).setting(key);
      if (info.choosesExecutable) {
        const allowed = await ask()(
          `Acadus: change ${key}`,
          `An AI agent wants to set the Acadus setting '${key}' to:\n${str(args, 'value')}`,
        );
        if (!allowed) {
          throw new ToolError(
            `${key} chooses which program Acadus runs, so only you can change it. Set it in ~/.acadus/settings.json or in an environment variable, or approve the question when your client shows one.`,
          );
        }
      }
      if (original === undefined) throw new ToolError('acadus_update_setting is not available.');
      return await original(context, args);
    },
  };
}

export interface CreatedMcpServer {
  readonly server: Server;
  readonly toolbox: Toolbox;
  /** Asks the person behind the client a yes or no question. */
  readonly ask: Asker;
}

/**
 * The protocol server over the tools of the IDE's MCP server that do not need an editor. One server serves
 * every project folder a call names with `projectPath`, and the folder of the host when it names none.
 */
export function createMcpServer(host: CliHost, options: { version: string }): CreatedMcpServer {
  const server = new Server(
    { name: 'acadus', version: options.version },
    { capabilities: { tools: {} } },
  );
  const asker = elicitationAsker(server);
  const toolbox = new Toolbox({
    specs: servedSpecs(),
    handlers: preparingHandlers(handlersWith(() => asker)),
    resolver: host.resolver,
    braveMode: () => host.defaultWorkspace().platform.settings.get('acadus.mcp.braveMode'),
    log: host.log,
  });

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: toolbox.list().map((spec) => ({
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
      const outcome = await toolbox.call(name, args, {
        signal: extra.signal,
        ...(progress ? { progress } : {}),
      });
      return {
        content: [{ type: 'text' as const, text: outcome.text }],
        ...(outcome.isError ? { isError: true } : {}),
      };
    } catch (error) {
      if (error instanceof UnknownToolError || error instanceof InvalidToolArgumentsError) {
        throw new McpError(ErrorCode.InvalidParams, error.message);
      }
      host.log.error(error instanceof Error ? error : String(error));
      throw error;
    }
  });

  return { server, toolbox, ask: asker };
}
