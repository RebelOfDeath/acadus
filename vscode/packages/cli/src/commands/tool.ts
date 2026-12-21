import { TOOL_SPECS } from '@acadus/core';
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
 * Runs one of the MCP tools and prints its JSON result on stdout. This is how scripts and the Claude Code
 * pane reach every tool without speaking MCP. A tool that reports an error exits with 1 and prints the
 * message on stderr.
 */
export async function runTool(
  tools: LocalTools,
  io: CommandIo,
  options: ToolOptions,
): Promise<CommandResult> {
  if (options.list) {
    for (const spec of TOOL_SPECS) io.out(`${spec.name}\t${firstSentence(spec.description)}`);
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
  const result = await tools.call<unknown>(name, args);
  io.out(JSON.stringify(result, null, 2));
  return { code: 0 };
}

function firstSentence(text: string): string {
  const end = text.indexOf('. ');
  return end === -1 ? text : text.slice(0, end + 1);
}
