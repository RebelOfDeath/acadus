/**
 * A failure that a tool call reports to its caller as a normal error result, with this text. The message
 * is shown to people and agents as it is, so write it for them (name the next step). Kotlin:
 * `AcadusToolException`. The MCP host maps it to a result with `isError: true`; other errors are bugs and
 * are logged. The message texts are part of the contract with agents: copy them from the Kotlin code.
 */
export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolError';
  }
}
