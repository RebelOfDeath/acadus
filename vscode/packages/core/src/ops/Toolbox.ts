import { CancellationTokenSource, isCancellation } from '../contracts/cancellation';
import { ToolError } from '../contracts/errors';
import type { Logger } from '../contracts/logger';
import type { Operation, ProgressStep } from '../contracts/progress';
import type { WorkspaceResolver } from '../contracts/projects';
import type { AcadusWorkspace } from '../contracts/workspace';
import { ManifestUnreadableError } from '../manifest/ManifestWriteServiceImpl';
import { McpSessionKey } from './McpSession';
import { ImageToolResult, type ToolContext, type ToolHandlers } from './ToolContext';
import type { ToolSpec } from './ToolSpec';
import { InvalidToolArgumentsError, validateArguments } from './validate';

/** The name is not one of the tools. The host reports it as a protocol error. */
export class UnknownToolError extends Error {
  constructor(name: string) {
    super(`Unknown tool: ${name}`);
    this.name = 'UnknownToolError';
  }
}

/** What a call returns: the text for the client and whether it is an error result. */
export interface ToolOutcome {
  text: string;
  isError: boolean;
  /** Pictures that go along with the text, base64. */
  images?: readonly { data: string; mimeType: string }[];
}

export interface ToolCallOptions {
  /** Aborted when the client gives up (the HTTP request closed or the call was cancelled). */
  signal?: AbortSignal;
  /** Receives progress of long work, for the client's progress notifications. */
  progress?: (step: ProgressStep) => void;
}

export interface ToolboxOptions {
  specs: readonly ToolSpec[];
  handlers: ToolHandlers;
  resolver: WorkspaceResolver;
  /**
   * Whether brave mode (run without asking) is on. Asked at every confirmation, so a change takes effect on
   * the next call. A failure to read it counts as off (parity item AGT-25).
   */
  braveMode: () => boolean;
  log?: Logger;
}

function isBrave(read: () => boolean): boolean {
  try {
    return read();
  } catch {
    return false;
  }
}

const DECLINED_PREFIX = 'Acadus: ';

/**
 * The tools without a transport: lists them, validates a call, picks the project, runs the handler and
 * turns the result or the failure into text. The MCP host wraps it; tests call it directly.
 */
export class Toolbox {
  private readonly byName = new Map<string, ToolSpec>();

  constructor(private readonly options: ToolboxOptions) {
    for (const spec of options.specs) this.byName.set(spec.name, spec);
  }

  list(): readonly ToolSpec[] {
    return this.options.specs;
  }

  has(name: string): boolean {
    return this.byName.has(name);
  }

  /**
   * Run a tool. Rejects with {@link UnknownToolError} or {@link InvalidToolArgumentsError} (protocol errors);
   * every other failure is an outcome with `isError: true` and the message the agent should read.
   */
  async call(
    name: string,
    rawArguments: Readonly<Record<string, unknown>> | undefined,
    call: ToolCallOptions = {},
  ): Promise<ToolOutcome> {
    const spec = this.byName.get(name);
    if (!spec) throw new UnknownToolError(name);
    const { args, projectPath } = validateArguments(spec, rawArguments);
    const handler = this.options.handlers[name];
    try {
      if (!handler) {
        throw new ToolError(`${name} is not available in this build yet.`);
      }
      const workspace = this.options.resolver.resolve(projectPath);
      const context = this.contextFor(workspace, call);
      const result = await handler(context, args);
      if (result instanceof ImageToolResult) {
        return { text: JSON.stringify(result.value), isError: false, images: result.images };
      }
      return {
        text: typeof result === 'string' ? result : JSON.stringify(result ?? null),
        isError: false,
      };
    } catch (error) {
      return { text: this.failureText(name, error, call), isError: true };
    }
  }

  private failureText(name: string, error: unknown, call: ToolCallOptions): string {
    if (error instanceof ToolError) return error.message;
    if (error instanceof ManifestUnreadableError) {
      return `The manifest could not be updated: ${error.message}. Fix .acadus/manifest.yaml and retry.`;
    }
    if (isCancellation(error)) {
      return call.signal?.aborted ? 'The request was cancelled.' : 'The operation was cancelled.';
    }
    const message = error instanceof Error ? error.message : String(error);
    this.options.log?.error(
      `${name} failed: ${error instanceof Error ? (error.stack ?? message) : message}`,
    );
    return `Acadus failed: ${message}`;
  }

  private contextFor(workspace: AcadusWorkspace, call: ToolCallOptions): ToolContext {
    const { braveMode } = this.options;
    const source = new CancellationTokenSource();
    const signal = call.signal;
    if (signal) {
      if (signal.aborted) source.cancel();
      else signal.addEventListener('abort', () => source.cancel(), { once: true });
    }
    const operation: Operation = {
      progress: { report: (step) => call.progress?.(step) },
      token: source.token,
    };
    const aborted = (): boolean => signal?.aborted === true || source.token.isCancellationRequested;
    return {
      workspace,
      session: workspace.get(McpSessionKey),
      operation,
      async confirm(title, details) {
        if (isBrave(braveMode)) return;
        if (aborted()) {
          throw new ToolError(
            'The request was cancelled before the user was asked, so nothing was run.',
          );
        }
        const allowed = await workspace.platform.prompts.confirm({
          title,
          message: details,
          level: 'danger',
          confirmLabel: 'Allow',
          cancelLabel: 'Deny',
        });
        if (!allowed) {
          const shown = title.startsWith(DECLINED_PREFIX)
            ? title.slice(DECLINED_PREFIX.length)
            : title;
          throw new ToolError(`The user declined: ${shown}.`);
        }
        if (aborted()) {
          throw new ToolError(
            'The request was cancelled while the confirmation was open, so nothing was run.',
          );
        }
      },
      task<T>(title: string, work: (operation: Operation) => Promise<T>): Promise<T> {
        return workspace.platform.prompts.withProgress({ title, cancellable: true }, (shown) => {
          const merged = new CancellationTokenSource(source.token);
          const subscription = shown.token.onCancellationRequested(() => merged.cancel());
          const combined: Operation = {
            progress: {
              report: (step) => {
                shown.progress.report(step);
                call.progress?.(step);
              },
            },
            token: merged.token,
          };
          return work(combined).finally(() => {
            subscription.dispose();
            merged.dispose();
          });
        });
      },
    };
  }
}

export { InvalidToolArgumentsError };
