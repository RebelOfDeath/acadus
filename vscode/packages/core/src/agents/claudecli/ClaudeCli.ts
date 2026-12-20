/**
 * Helper of {@link ClaudeCliEngine} for invoking the Claude Code CLI headlessly (`claude -p ... --output-format json`).
 * Centralizes the invocation contract so the engine cannot accidentally omit `-p`, which launches an
 * interactive session instead of returning a single JSON result.
 *
 * This directory is the only place that may build a Claude Code command line: every other part of the
 * extension runs Claude Code through a job submitted to the agent service. The guard test in
 * `test/guards/claudeCliGuard.test.ts` fails when any other source file mentions the helper below or one
 * of the flags only this folder uses. Kotlin: `agents/claudecli/ClaudeCli.kt`.
 */

/** What to run: the argument vector (program first) and the working directory. Nothing is started here. */
export interface ClaudeCommand {
  argv: string[];
  cwd?: string;
}

export interface ClaudeCommandOptions {
  cliPath: string;
  prompt: string;
  systemPrompt?: string | null;
  model?: string | null;
  /** `""` switches every tool off; `undefined` leaves the CLI's tools alone. */
  tools?: string;
  workDirectory?: string | null;
  /** For example `bypassPermissions` for a full agentic session (edits, bash, skills) with no prompts. */
  permissionMode?: string | null;
  extraArgs?: readonly string[];
}

/** The `claude -p --output-format json` envelope; the callee's own reply lands in `result`. */
export interface ClaudeEnvelope {
  isError: boolean;
  result: string;
  sessionId: string | null;
  numTurns: number | null;
  totalCostUsd: number | null;
  usage: { inputTokens: number | null; outputTokens: number | null } | null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export const ClaudeCli = {
  buildCommand(options: ClaudeCommandOptions): ClaudeCommand {
    const argv = [
      options.cliPath,
      '-p',
      options.prompt,
      '--output-format',
      'json',
      '--strict-mcp-config',
      '--no-session-persistence',
    ];
    if (options.systemPrompt && options.systemPrompt.trim() !== '') {
      argv.push('--system-prompt', options.systemPrompt);
    }
    if (options.model && options.model.trim() !== '') argv.push('--model', options.model);
    if (options.tools !== undefined) argv.push('--tools', options.tools);
    if (options.permissionMode && options.permissionMode.trim() !== '') {
      argv.push('--permission-mode', options.permissionMode);
    }
    argv.push(...(options.extraArgs ?? []));
    return options.workDirectory ? { argv, cwd: options.workDirectory } : { argv };
  },

  /** The envelope in `stdout`, or `null` when it is not a JSON object. */
  parse(stdout: string): ClaudeEnvelope | null {
    let value: unknown;
    try {
      value = JSON.parse(stdout.trim());
    } catch {
      return null;
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const raw = value as Record<string, unknown>;
    const usage = raw['usage'];
    const usageObject =
      typeof usage === 'object' && usage !== null ? (usage as Record<string, unknown>) : null;
    return {
      isError: raw['is_error'] === true,
      result: typeof raw['result'] === 'string' ? raw['result'] : '',
      sessionId: typeof raw['session_id'] === 'string' ? raw['session_id'] : null,
      numTurns: numberOrNull(raw['num_turns']),
      totalCostUsd: numberOrNull(raw['total_cost_usd']),
      usage: usageObject
        ? {
            inputTokens: numberOrNull(usageObject['input_tokens']),
            outputTokens: numberOrNull(usageObject['output_tokens']),
          }
        : null,
    };
  },
};
