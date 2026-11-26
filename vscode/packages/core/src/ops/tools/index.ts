import type { ToolHandlers } from '../ToolContext';

/**
 * Every tool handler, merged from the toolset modules in this folder. A name that has a spec in
 * `toolSpecs.ts` and no handler answers "not available in this build yet" (the experiment and runner tools
 * until workstream C5 lands).
 */
export const TOOL_HANDLERS: ToolHandlers = {};
