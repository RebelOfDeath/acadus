import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import {
  InvalidToolArgumentsError,
  SettingsOps,
  str,
  TOOL_HANDLERS,
  ToolError,
  Toolbox,
  type ToolContext,
  type ToolHandler,
  type ToolHandlers,
  UnknownToolError,
} from '@acadus/core';
import { type CliHost, tikzEngine } from '../host';
import { isTikzTool, withTikzState } from '../tikzEngine';
import { preparingHandlers } from '../tools';
import { cardResources, cardToolMeta, readCard } from './apps/resources';
import { adaptNextSteps, SERVER_INSTRUCTIONS, servedSpecs } from './tools';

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
    ...withValueChanges(TOOL_HANDLERS, [
      'acadus_regenerate',
      'acadus_regenerate_all_stale',
      'acadus_propagate_from_outputs',
    ]),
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

/** One value that a regeneration changed, and where the manuscript uses it. */
export interface ValueChange {
  artifactId: string;
  before: string | null;
  after: string | null;
  /** `file:line` of each binding. */
  usedAt: string[];
}

interface ArtifactRow {
  id: string;
  kind: string;
  currentValue: string | null;
  bindings?: { file: string; line: number | null; renderedText?: string | null }[];
}

/** What the manuscript shows for a value: the text last written to the generated values file. */
function shown(row: ArtifactRow | undefined): string | null {
  return row?.bindings?.find((b) => typeof b.renderedText === 'string')?.renderedText ?? null;
}

async function valueSnapshot(context: ToolContext): Promise<Map<string, ArtifactRow>> {
  const list = TOOL_HANDLERS['acadus_list_artifacts'];
  if (list === undefined) return new Map();
  try {
    const result = (await list(context, {})) as { artifacts?: ArtifactRow[] };
    return new Map(
      (result.artifacts ?? []).filter((a) => a.kind === 'value').map((a) => [a.id, a]),
    );
  } catch {
    return new Map();
  }
}

/**
 * The regeneration handlers with one more field in their result, `valueChanges`: each value the manuscript
 * uses whose text changed, old and new, with where it is used. In MCP mode rewrites are substitutions, so a value bound
 * with \acadusvalue changes in the PDF without a proposal, and this list is how the agent finds the
 * sentences to check.
 */
export function withValueChanges(handlers: ToolHandlers, names: readonly string[]): ToolHandlers {
  const wrapped: Record<string, ToolHandler> = {};
  for (const name of names) {
    const handler = handlers[name];
    if (handler === undefined) continue;
    wrapped[name] = async (context, args) => {
      const before = await valueSnapshot(context);
      const result = await handler(context, args);
      if (result === null || typeof result !== 'object') return result;
      const after = await valueSnapshot(context);
      const valueChanges: ValueChange[] = [];
      for (const [id, now] of after) {
        // Only values the manuscript uses, compared as the PDF shows them.
        if ((now.bindings ?? []).length === 0) continue;
        const then = shown(before.get(id));
        const current = shown(now) ?? now.currentValue;
        if (then === current) continue;
        valueChanges.push({
          artifactId: id,
          before: then,
          after: current,
          usedAt: (now.bindings ?? []).map((b) =>
            b.line === null ? b.file : `${b.file}:${b.line}`,
          ),
        });
      }
      return { ...(result as Record<string, unknown>), valueChanges };
    };
  }
  return wrapped;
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
    { capabilities: { tools: {}, resources: {} }, instructions: SERVER_INSTRUCTIONS },
  );
  const asker = elicitationAsker(server);
  // Looked up once: a package installed later is found by the next server.
  const tikz = tikzEngine();
  const toolbox = new Toolbox({
    specs: servedSpecs(),
    handlers: preparingHandlers(
      withTikzState(
        handlersWith(() => asker),
        tikz,
      ),
    ),
    resolver: host.resolver,
    braveMode: () => host.defaultWorkspace().platform.settings.get('acadus.mcp.braveMode'),
    log: host.log,
  });

  // Without the diagram engine its tools are not offered, so they take no context from the agent.
  const listed = () => toolbox.list().filter((spec) => tikz.available || !isTikzTool(spec.name));

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: listed().map((spec) => {
      // A card for hosts that render MCP Apps. `_meta` goes to the host, not to the model.
      const meta = cardToolMeta(spec.name);
      return {
        name: spec.name,
        description: spec.description,
        inputSchema: {
          type: 'object' as const,
          properties: spec.inputSchema.properties,
          required: [...spec.inputSchema.required],
        },
        ...(meta === undefined ? {} : { _meta: meta }),
      };
    }),
  }));

  server.setRequestHandler(ListResourcesRequestSchema, () => ({ resources: cardResources() }));

  server.setRequestHandler(ReadResourceRequestSchema, (request) => {
    const card = readCard(request.params.uri);
    if (card === undefined) {
      throw new McpError(ErrorCode.InvalidParams, `Unknown resource: ${request.params.uri}`);
    }
    return card;
  });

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
    if (!tikz.available && isTikzTool(name)) {
      return { content: [{ type: 'text' as const, text: tikz.reason }], isError: true };
    }
    try {
      const outcome = await toolbox.call(name, args, {
        signal: extra.signal,
        ...(progress ? { progress } : {}),
      });
      return {
        content: [
          { type: 'text' as const, text: outcome.isError ? outcome.text : forAgent(outcome.text) },
          ...(outcome.images ?? []).map((image) => ({ type: 'image' as const, ...image })),
        ],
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

/** A JSON result with next steps that name only tools this server serves. Plain text stays as it is. */
function forAgent(text: string): string {
  if (!text.startsWith('{')) return text;
  try {
    return JSON.stringify(adaptNextSteps(JSON.parse(text)));
  } catch {
    return text;
  }
}
