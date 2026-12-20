import { TOOL_SPECS, type ToolSpec } from '@acadus/core';

/**
 * The tools of the IDE's MCP server that `acadus mcp` leaves out, with the reason. Everything else is
 * served under the same name, with the same arguments and the same result.
 */
export const EXCLUDED_TOOLS: Readonly<Record<string, string>> = {
  acadus_agent_jobs:
    'Lists the jobs of the IDE agent runner. Here the coding agent that calls the tools is the agent.',
  acadus_agent_engines:
    'Reports the engines of the IDE agent runner. Here the coding agent that calls the tools is the agent.',
  acadus_plan_idea:
    'Starts an implementation flow that runs an agent in a git worktree and is reviewed in the IDE.',
  acadus_plans: 'Part of the IDE implementation flow (plans, worktrees, review).',
  acadus_approve_plan: 'Part of the IDE implementation flow (plans, worktrees, review).',
  acadus_implement_plan: 'Part of the IDE implementation flow (plans, worktrees, review).',
  acadus_implementation_feedback: 'Part of the IDE implementation flow (plans, worktrees, review).',
  acadus_review_implementation: 'Part of the IDE implementation flow (plans, worktrees, review).',
  acadus_mark_plan_implemented: 'Part of the IDE implementation flow (plans, worktrees, review).',
  acadus_kb_open: 'Opens a knowledge base page in an editor tab. A terminal has no tab to open.',
  acadus_kb_connect_agents:
    'Registers the knowledge base MCP server in the Claude Code configuration. The acadus-kb plugin does that.',
  acadus_set_secret:
    'Stores a secret in the IDE key store. Set tokens in the environment or in ~/.acadus/secrets.json.',
};

/** The specs `acadus mcp` serves, in the order of the IDE's server. */
export function servedSpecs(): readonly ToolSpec[] {
  return TOOL_SPECS.filter((spec) => !(spec.name in EXCLUDED_TOOLS));
}
