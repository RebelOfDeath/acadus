import { TOOL_SPECS } from '@acadus/core';
import { isTikzTool } from '../tikzEngine';
import type { LocalTools } from '../tools';
import { type CommandIo, type CommandResult, UsageError } from './common';

export interface ToolOptions {
  /** The tool's name, with or without the `acadus_` prefix. */
  name: string | undefined;
  /** The arguments as one JSON object. */
  args: string | undefined;
  list: boolean;
}

/**
 * Runs one of the MCP tools and prints its result on stdout: JSON, or plain text for the few tools that answer
 * with text (`read_run_log`). This is how scripts and the Claude Code
 * pane reach every tool without speaking MCP. A tool that reports an error exits with 1 and prints the
 * message on stderr.
 */
export async function runTool(
  tools: LocalTools,
  io: CommandIo,
  options: ToolOptions,
): Promise<CommandResult> {
  if (options.list) {
    for (const spec of TOOL_SPECS) {
      if (!tools.tikz.available && isTikzTool(spec.name)) continue;
      io.out(`${spec.name}\t${firstSentence(spec.description)}`);
    }
    return { code: 0 };
  }
  if (!options.name)
    throw new UsageError(
      'Name a tool, for example `acadus tool list_runs`, or run `acadus tool --list`.',
    );
  const name = options.name.startsWith('acadus_') ? options.name : `acadus_${options.name}`;
  if (!TOOL_SPECS.some((spec) => spec.name === name)) {
    throw new UsageError(`Unknown tool '${name}'. Run \`acadus tool --list\`.`);
  }
  // Without the engine no argument matters.
  if (!tools.tikz.available && isTikzTool(name)) await tools.callText(name);
  let args: Record<string, unknown> = {};
  if (options.args !== undefined && options.args.trim() !== '') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(options.args);
    } catch {
      throw new UsageError(
        'The tool arguments must be one JSON object, for example {"producerId": "train"}.',
      );
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new UsageError(
        'The tool arguments must be one JSON object, for example {"producerId": "train"}.',
      );
    }
    args = parsed as Record<string, unknown>;
  }
  const text = await tools.callText(name, args);
  io.out(pretty(text));
  return { code: 0 };
}

/** JSON results are indented for reading; a tool that answers with plain text (a run log) is printed as it is. */
function pretty(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

function firstSentence(text: string): string {
  const end = text.indexOf('. ');
  return end === -1 ? text : text.slice(0, end + 1);
}
