import path from 'node:path';
import type { AgentResult, AgentUsage } from '../../model/agents';
import type { CompletableAgentHandle } from '../CompletableAgentHandle';

const ERROR_TAIL = 500;
const FATAL =
  /401 unauthorized|not logged in|codex login|invalid api key|usage limit|model is not supported|model_not_found/i;

type Json = Record<string, unknown>;

function asObject(value: unknown): Json | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Json)
    : undefined;
}

function str(object: Json | undefined, key: string): string | undefined {
  const value = object?.[key];
  return typeof value === 'string' ? value : undefined;
}

function long(object: Json | undefined, key: string): number | undefined {
  const value = object?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : undefined;
}

/** The message inside an API error that Codex passes on as a JSON string, else the text's tail. */
export function codexErrorText(message: string | null | undefined): string {
  if (message === null || message === undefined || message.trim() === '') return '';
  let inner: Json | undefined;
  try {
    inner = asObject(asObject(JSON.parse(message))?.['error']);
  } catch {
    inner = undefined;
  }
  const text = str(inner, 'message');
  if (text !== undefined) {
    const code = str(inner, 'code') ?? str(inner, 'type') ?? 'error';
    return `${code}: ${text}`;
  }
  return message.slice(-ERROR_TAIL);
}

/**
 * Reads `codex exec --json` output: one JSON event per line. A line that is not JSON (a stray warning) is
 * skipped. The final text is the last `agent_message` item. Kotlin: `CodexCliEngine.EventParser`.
 */
export class CodexEventParser {
  private readonly started = new Set<string>();
  private readonly changed = new Set<string>();
  private lastMessage: string | null = null;
  private turnCompleted = false;
  private failure: string | null = null;
  private input = 0;
  private cached = 0;
  private output = 0;
  private haveUsage = false;
  /** Also tried when a reported path is absolute, for a work folder behind a symbolic link. */
  canonicalWorkDir: string | undefined;

  constructor(
    private readonly handle: CompletableAgentHandle,
    private readonly workDir: string,
  ) {}

  feedLine(raw: string): void {
    const line = raw.trim();
    if (!line.startsWith('{')) return;
    let event: Json | undefined;
    try {
      event = asObject(JSON.parse(line));
    } catch {
      return;
    }
    if (!event) return;
    switch (str(event, 'type')) {
      case 'item.started': {
        const item = asObject(event['item']);
        if (item) this.onItem(item, false);
        break;
      }
      case 'item.completed': {
        const item = asObject(event['item']);
        if (item) this.onItem(item, true);
        break;
      }
      case 'turn.completed': {
        this.turnCompleted = true;
        this.failure = null;
        const usage = asObject(event['usage']);
        if (usage) this.onUsage(usage);
        break;
      }
      case 'turn.failed':
        this.failure = codexErrorText(
          str(asObject(event['error']), 'message') ?? str(event, 'message'),
        );
        break;
      case 'error':
        this.failure = codexErrorText(str(event, 'message'));
        break;
      default:
        break;
    }
  }

  private onItem(item: Json, completed: boolean): void {
    const id = str(item, 'id') ?? '';
    switch (str(item, 'type')) {
      case 'agent_message': {
        const text = str(item, 'text');
        if (completed && text !== undefined) {
          this.lastMessage = text;
          this.handle.emit({ type: 'text', text });
        }
        break;
      }
      case 'command_execution':
        this.toolCall(id, completed, 'shell', str(item, 'command') ?? '');
        break;
      case 'mcp_tool_call':
        this.toolCall(id, completed, `${str(item, 'server') ?? ''}.${str(item, 'tool') ?? ''}`, '');
        break;
      case 'file_change':
        if (completed) {
          const changes = Array.isArray(item['changes']) ? item['changes'] : [];
          for (const change of changes) {
            const changePath = str(asObject(change), 'path');
            if (changePath === undefined) continue;
            const relative = this.relativeTo(changePath);
            if (!this.changed.has(relative)) {
              this.changed.add(relative);
              this.handle.emit({ type: 'file-change', path: relative });
            }
          }
        }
        break;
      default:
        break;
    }
  }

  /** One tool-call event per item: when it starts, or when it completes if the start was not reported. */
  private toolCall(id: string, completed: boolean, tool: string, detail: string): void {
    if (!completed) {
      this.started.add(id);
      this.handle.emit({ type: 'tool-call', tool, detail });
    } else if (!this.started.has(id)) {
      this.handle.emit({ type: 'tool-call', tool, detail });
    }
  }

  private relativeTo(file: string): string {
    if (!path.isAbsolute(file)) return file;
    for (const base of [this.workDir, this.canonicalWorkDir]) {
      if (base === undefined) continue;
      const relative = path.relative(base, file);
      if (!relative.startsWith('..') && !path.isAbsolute(relative)) {
        return relative.split(path.sep).join('/');
      }
    }
    return file;
  }

  /** `input_tokens` in a `turn.completed` block includes the cached ones; the cached ones are counted apart. */
  private onUsage(usage: Json): void {
    const total = long(usage, 'input_tokens') ?? 0;
    const cached = long(usage, 'cached_input_tokens') ?? 0;
    this.input += Math.max(total - cached, 0);
    this.cached += cached;
    this.output += long(usage, 'output_tokens') ?? 0;
    this.haveUsage = true;
    const update: AgentUsage = {
      inputTokens: this.input,
      outputTokens: this.output,
      cacheReadTokens: this.cached,
    };
    this.handle.emit({ type: 'usage', usage: update });
  }

  result(exitCode: number | null, stderr: string): AgentResult {
    const usage: AgentUsage | null = this.haveUsage
      ? { inputTokens: this.input, outputTokens: this.output, cacheReadTokens: this.cached }
      : null;
    const files = this.changed.size > 0 ? [...this.changed] : null;
    if (this.turnCompleted && this.lastMessage !== null) {
      return { status: 'succeeded', text: this.lastMessage, usage, changedFiles: files };
    }
    const tail = stderr.trim().slice(-ERROR_TAIL);
    const exit = exitCode === null ? 'no exit code' : `exit ${exitCode}`;
    const why =
      this.failure !== null && this.failure !== ''
        ? this.failure
        : tail !== ''
          ? tail
          : this.turnCompleted
            ? 'codex finished without a reply'
            : `codex exec ended with no result (${exit})`;
    return {
      status: 'failed',
      text: '',
      error: `codex exec failed (${exit}): ${why}`,
      usage,
      changedFiles: files,
      engineUnavailable: FATAL.test(why),
    };
  }
}
