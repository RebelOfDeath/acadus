import {
  TOOL_HANDLERS,
  TOOL_SPECS,
  Toolbox,
  ToolError,
  type ToolHandler,
  type ToolHandlers,
} from '@acadus/core';
import { type CliHost, prepareWorkspace, tikzEngine } from './host';
import { isTikzTool, type TikzEngineState, withTikzState } from './tikzEngine';

/** Raised when a tool reports a failure. The message is the one an agent would read. */
export class ToolFailure extends ToolError {
  constructor(
    readonly tool: string,
    message: string,
  ) {
    super(message);
    this.name = 'ToolFailure';
  }
}

/**
 * Runs the tools of the IDE's MCP server in this process, so the commands do what the tools do. The person
 * who typed the command has already said yes, so nothing asks again.
 */
export class LocalTools {
  private readonly toolbox: Toolbox;
  /** Whether the diagram tools have their engine. */
  readonly tikz: TikzEngineState = tikzEngine();

  constructor(
    host: CliHost,
    private readonly signal?: AbortSignal,
  ) {
    this.toolbox = new Toolbox({
      specs: TOOL_SPECS,
      handlers: preparingHandlers(withTikzState(TOOL_HANDLERS, this.tikz)),
      resolver: host.resolver,
      braveMode: () => true,
      log: host.log,
    });
  }

  /** Call a tool and return its JSON result. Throws {@link ToolFailure} when the tool reports an error. */
  async call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    return JSON.parse(await this.callText(name, args)) as T;
  }

  /** Call a tool and return its result as the agent reads it: JSON for most tools, plain text for a few (run logs). */
  async callText(name: string, args: Record<string, unknown> = {}): Promise<string> {
    if (!this.tikz.available && isTikzTool(name)) throw new ToolFailure(name, this.tikz.reason);
    const outcome = await this.toolbox.call(name, args, this.signal ? { signal: this.signal } : {});
    if (outcome.isError) throw new ToolFailure(name, outcome.text);
    return outcome.text;
  }
}

/** The toolsets that read the provenance graph. */
const GRAPH_TOOLSETS = new Set([
  'Provenance',
  'Regeneration',
  'Manuscript',
  'Manifest',
  'TextRules',
]);

/** Tools of other toolsets that read it. The rest of those toolsets would only become slower. */
const GRAPH_TOOLS = new Set(['acadus_slides_inspect']);

/**
 * The handlers with a first step for those that read the graph: bring it up to date with the files on disk,
 * because nothing watches them here.
 */
export function preparingHandlers(handlers: ToolHandlers): ToolHandlers {
  const wrapped: Record<string, ToolHandler> = { ...handlers };
  for (const spec of TOOL_SPECS) {
    const handler = handlers[spec.name];
    if (!handler) continue;
    if (!GRAPH_TOOLSETS.has(spec.toolset) && !GRAPH_TOOLS.has(spec.name)) continue;
    wrapped[spec.name] = async (context, args) => {
      await prepareWorkspace(context.workspace);
      return await handler(context, args);
    };
  }
  return wrapped;
}
