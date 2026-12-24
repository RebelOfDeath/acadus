import { TOOL_SPECS, type ToolSpec } from '@acadus/core';

/**
 * The tools of the IDE's MCP server that `acadus mcp` leaves out, with the reason. Everything else is
 * served under the same name and with the same arguments. The descriptions are adjusted for a coding agent
 * ({@link forCodingAgent}), and a few results gain fields (see `server.ts`).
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
  acadus_set_secret:
    'Stores a secret in the IDE key store. Set tokens in the environment or in ~/.acadus/secrets.json.',
};

/**
 * Wording of the IDE's descriptions that is wrong for a coding agent, with what replaces it. In MCP mode
 * the client asks the person before a call (brave mode is on), there is no IDE window, and secrets and
 * settings live in `~/.acadus/`.
 */
const REWORDING: readonly (readonly [RegExp, string])[] = [
  [
    / that the person agreed with\. Asks the person to confirm\./g,
    ' that the person agreed with. Show them the rules and their sentences first.',
  ],
  [
    / ?The IDE asks the user first unless MCP brave mode is on, since this publishes to a shared project\./g,
    ' It publishes to a shared project, so ask the user first.',
  ],
  [
    /, so the IDE asks the user first(?:, showing how many runs will start,)? unless MCP brave mode is on\./g,
    '.',
  ],
  [/ ?The IDE asks the user first unless MCP brave mode is on\./g, ''],
  [
    / ?Copying a file from outside the project asks the user first unless MCP brave mode is on\./g,
    '',
  ],
  [
    /, and api\.iconify\.design when the user turned online icons on; otherwise it asks the user first unless MCP brave mode is on\./g,
    ', and api.iconify.design, which gets the search words. Keep names of unpublished work out of them.',
  ],
  [
    / Asks the person to confirm\. Call it after you wrote rules or changed a sentence that has one\./g,
    ' Show the person each rule with its sentence first, and call this only for those they agree with.',
  ],
  [/ unless MCP brave mode is on/g, ''],
  [/ of the Acadus research project open in the IDE:/g, ' of the Acadus research project:'],
  [/, as Register Producer does\./g, '.'],
  [/, as shown in the Runs tab:/g, ':'],
  [/, what approving it in the review dialog does\./g, '.'],
  [/ in the IDE password safe\./g, ' in ~/.acadus/secrets.json.'],
  [/ outlives this call and the IDE\./g, ' outlives this call and the session.'],
  [
    /ide: Settings > Tools > Acadus for all projects/g,
    'ide: ~/.acadus/settings.json for all projects',
  ],
  [/ and opens it in the IDE's knowledge base tab\./g, '.'],
  [/ With open true the trajectory also opens in the IDE\./g, ''],
  [
    / Rewrites, when a setting asks for them, are returned with ids and never applied automatically \(see acadus_apply_rewrite\)\./g,
    ' valueChanges lists each value that changed, old and new, with where the manuscript uses it: read those sentences and fix any claim the new value no longer supports. Text that quotes a changed number literally comes back as a proposed rewrite with an id for acadus_apply_rewrite.',
  ],
  [
    / Returns per-producer results and proposed prose rewrites\./g,
    ' Returns per-producer results, valueChanges (old and new value and where each is used) and proposed rewrites.',
  ],
];

/** A description as a coding agent should read it. */
export function forCodingAgent(description: string): string {
  let text = description;
  for (const [pattern, replacement] of REWORDING) text = text.replace(pattern, replacement);
  return text;
}

/** The specs `acadus mcp` serves, in the order of the IDE's server, with descriptions for a coding agent. */
export function servedSpecs(): readonly ToolSpec[] {
  return TOOL_SPECS.filter((spec) => !(spec.name in EXCLUDED_TOOLS)).map((spec) => ({
    ...spec,
    description: forCodingAgent(spec.description),
  }));
}

/** What the server tells the client about itself when it connects (MCP `instructions`). */
export const SERVER_INSTRUCTIONS = `Acadus keeps a LaTeX manuscript in step with the scripts that produce its numbers and figures. A producer is a script, an artifact is a value or figure it writes, and a binding is where the manuscript uses it (\\acadusvalue{id}, or a "% acadus:figure id=..." comment above \\includegraphics). An artifact is stale when its script or inputs changed since the last run.

Start with acadus_status. Regenerating runs the person's scripts, so say which producers will run first, and ask before slow, paid, GPU or remote runs. After a regeneration, read valueChanges: check each sentence that uses a changed value and rewrite it when its claim no longer holds. ruleProblems lists the claims stated as rules ("% acadus:holds a > b" above a sentence) that the new values break. Never edit the generated values file or a result file by hand. The acadus skill has the full loop.`;

/** The next steps of a result, without the tools this server does not serve. */
export function adaptNextSteps(result: unknown): unknown {
  if (result === null || typeof result !== 'object' || Array.isArray(result)) return result;
  const record = result as Record<string, unknown>;
  const out: Record<string, unknown> = { ...record };
  for (const [key, value] of Object.entries(record)) {
    if (key === 'nextSteps' && Array.isArray(value)) {
      out[key] = value
        .map((step: unknown) => (typeof step === 'string' ? adaptStep(step) : step))
        .filter((step) => step !== null);
    } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = adaptNextSteps(value);
    }
  }
  return out;
}

const KB_REVIEW = /: acadus_kb_open with view 'review'\.$/;

function adaptStep(step: string): string | null {
  const reviewed = step.replace(
    KB_REVIEW,
    ': open the Review page of the acadus-kb web UI (acadus-kb serve web --open).',
  );
  const kept = reviewed
    .split('; ')
    .filter((part) => !Object.keys(EXCLUDED_TOOLS).some((name) => part.includes(name)));
  if (kept.length === 0) return null;
  const text = kept.join('; ');
  return /[.!?]$/.test(text) ? text : `${text}.`;
}
