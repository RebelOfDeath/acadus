import type { AcadusWorkspace } from '../contracts/workspace';
import type { Operation } from '../contracts/progress';
import type { McpSession } from './McpSession';

/**
 * What a tool handler gets besides its arguments. The dispatcher builds one per call, for the workspace
 * the call's `projectPath` resolved to.
 */
export interface ToolContext {
  /** The project this call acts on (parity item AGT-22). */
  readonly workspace: AcadusWorkspace;
  /** The pending rewrites, Overleaf conflicts and template migration of this project (AGT-26). */
  readonly session: McpSession;
  /** Progress to the client and cancellation when the client gives up. Pass it to long work. */
  readonly operation: Operation;
  /**
   * Ask the user before an agent runs code or reaches outside the project, unless brave mode is on. Resolves
   * when allowed; throws a {@link ToolError} "The user declined: <title without the Acadus: prefix>." when
   * denied, and a refusal when the client gave up while the question was open. Kotlin: `confirmWithUser`.
   */
  confirm(title: string, details: string): Promise<void>;
  /**
   * Run long work under a visible, cancellable progress display titled `title` (for example
   * `Acadus: compiling manuscript`). Cancelling the display or the client's request cancels the operation
   * the work receives. Kotlin: `acadusTask`.
   */
  task<T>(title: string, work: (operation: Operation) => Promise<T>): Promise<T>;
}

/** The logic of one tool: arguments are validated and defaulted by the dispatcher, the result is a plain JSON value. */
export type ToolHandler = (context: ToolContext, args: ToolArgs) => Promise<unknown>;

/** Validated arguments of a call, without `projectPath` and without nulls. */
export type ToolArgs = Readonly<Record<string, unknown>>;

/** A table of handlers by tool name. Every toolset module exports one. */
export type ToolHandlers = Readonly<Record<string, ToolHandler>>;

/** A result that carries pictures besides its JSON, for clients that show image content. */
export class ImageToolResult {
  constructor(
    readonly value: unknown,
    readonly images: readonly { data: string; mimeType: string }[],
  ) {}
}
