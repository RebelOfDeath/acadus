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
  /** `--bare` or `--safe-mode`: leaves out hooks, skills, plugins, MCP servers and CLAUDE.md files. */
  isolation?: ClaudeIsolation | null;
  effort?: string | null;
  extraArgs?: readonly string[];
}

export type ClaudeIsolation = '--bare' | '--safe-mode';

/** The flags older versions of Claude Code do not have. A call that fails on one is made again without them. */
const LEAN_FLAGS = ['--bare', '--safe-mode', '--effort', '--json-schema'] as const;

/** The `claude -p --output-format json` envelope; the callee's own reply lands in `result`. */
export interface ClaudeEnvelope {
  isError: boolean;
  result: string;
  sessionId: string | null;
  numTurns: number | null;
  totalCostUsd: number | null;
  usage: {
    inputTokens: number | null;
    outputTokens: number | null;
    cacheReadTokens: number | null;
    cacheCreationTokens: number | null;
  } | null;
  /** The answer to `--json-schema`, as JSON text. */
  structuredOutput: string | null;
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
    if (options.isolation) argv.push(options.isolation);
    if (options.systemPrompt && options.systemPrompt.trim() !== '') {
      argv.push('--system-prompt', options.systemPrompt);
    }
    if (options.model && options.model.trim() !== '') argv.push('--model', options.model);
    if (options.effort && options.effort.trim() !== '') argv.push('--effort', options.effort);
    if (options.tools !== undefined) argv.push('--tools', options.tools);
    if (options.permissionMode && options.permissionMode.trim() !== '') {
      argv.push('--permission-mode', options.permissionMode);
    }
    argv.push(...(options.extraArgs ?? []));
    return options.workDirectory ? { argv, cwd: options.workDirectory } : { argv };
  },

  /**
   * How a call without tools leaves the person's setup out, so that it sends little and nothing in the setup changes
   * the answer. `--bare` signs in with an API key only, so without one it is `--safe-mode`. The knowledge base decides
   * the same way (`kb/src/acadus_kb/providers/claude_cli.py`).
   */
  isolationFor(env: Readonly<Record<string, string | undefined>>): ClaudeIsolation {
    return env['ANTHROPIC_API_KEY']?.trim() ? '--bare' : '--safe-mode';
  },

  /** The command without the flags that an older Claude Code does not know, or `null` when it has none of them. */
  withoutLeanFlags(argv: readonly string[]): string[] | null {
    const plain: string[] = [];
    for (let i = 0; i < argv.length; i++) {
      const flag = argv[i] as string;
      if (flag === '-p' || flag === '--system-prompt') plain.push(flag, argv[++i] ?? '');
      else if (flag === '--effort' || flag === '--json-schema') i++;
      else if (flag !== '--bare' && flag !== '--safe-mode') plain.push(flag);
    }
    return plain.length === argv.length ? null : plain;
  },

  /** Whether a failed call was refused because Claude Code does not know one of those flags. */
  rejectedLeanFlag(output: string): boolean {
    const match = /unknown option '?(--[a-z-]+)/.exec(output);
    return LEAN_FLAGS.some((flag) => flag === match?.[1]);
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
            cacheReadTokens: numberOrNull(usageObject['cache_read_input_tokens']),
            cacheCreationTokens: numberOrNull(usageObject['cache_creation_input_tokens']),
          }
        : null,
      structuredOutput:
        raw['structured_output'] === undefined || raw['structured_output'] === null
          ? null
          : JSON.stringify(raw['structured_output']),
    };
  },
};
