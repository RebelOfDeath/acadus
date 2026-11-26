import { decodeRecord, ideaRefShort, parsePlan } from '@acadus/core';

/** One lens of a banner. A lens without a command is the banner's sentence and cannot be clicked. */
export interface LensSpec {
  readonly title: string;
  readonly command?: string;
  readonly args?: readonly unknown[];
  readonly tooltip?: string;
}

/** The folders and file types the banners belong to (parity items IMP-22, IMP-23, XC-25). */
const PLAN_FILE = /^\.acadus\/plans\/([^/]+)\.md$/;
const RECORD_FILE = /^\.acadus\/implementations\/([^/]+)\.json$/;

/** The id of the plan whose file `relativePath` (project-relative, with `/`) is, or `undefined` for any other path. */
export function planIdOfPath(relativePath: string): string | undefined {
  return PLAN_FILE.exec(relativePath)?.[1];
}

/** Whether a project-relative path (with `/`) is a plan or an implementation record. */
export function isBannerFile(relativePath: string): boolean {
  return PLAN_FILE.test(relativePath) || RECORD_FILE.test(relativePath);
}

function sentence(title: string): LensSpec {
  return { title };
}

/**
 * The lenses of the plan banner: its sentence and one lens per action, the replacement of the plugin's editor
 * banner (VS Code has no banner API). `undefined` when the text does not parse as a plan, which shows no banner.
 */
export function planLenses(
  planId: string,
  text: string,
  workspaceRoot: string,
): LensSpec[] | undefined {
  const plan = parsePlan(text);
  if (!plan) return undefined;
  const idea = ideaRefShort(plan.idea);
  const target = { workspace: workspaceRoot, planId };
  const trajectory: LensSpec = {
    title: 'Idea trajectory',
    command: 'acadus.trajectory.show',
    args: [{ workspace: workspaceRoot, ideaId: plan.idea.idea }],
    tooltip: 'Show the timeline of the idea this plan is for',
  };
  switch (plan.status) {
    case 'draft':
      return [
        sentence(`Draft plan for ${idea}. Edit it, then approve it.`),
        {
          title: 'Approve plan',
          command: 'acadus.implementation.approvePlan',
          args: [target],
          tooltip: 'Approve the plan so an agent can implement it',
        },
        trajectory,
      ];
    case 'approved':
      return [
        sentence(`Approved plan for ${idea}.`),
        {
          title: 'Implement plan',
          command: 'acadus.implementation.implementPlan',
          args: [target],
          tooltip: 'Start an agent on its own branch and worktree',
        },
        {
          title: 'Review the diff',
          command: 'acadus.implementation.review',
          args: [target],
          tooltip: 'Open the branch diff against the commit it started from',
        },
        {
          title: 'Mark plan implemented',
          command: 'acadus.implementation.markImplemented',
          args: [target],
          tooltip: 'Mark the plan implemented after its branch is merged',
        },
        trajectory,
      ];
    default:
      return [sentence(`Plan for ${idea} (${plan.status}).`), trajectory];
  }
}

/** The lenses of the banner on an implementation record, or `undefined` when the text is not a record. */
export function recordLenses(text: string, workspaceRoot: string): LensSpec[] | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  const record = decodeRecord(parsed);
  if (!record) return undefined;
  return [
    sentence(
      `Implementation of plan ${record.plan} for ${record.idea.idea}@${record.idea.version} (${record.state}).`,
    ),
    {
      title: 'Idea trajectory',
      command: 'acadus.trajectory.show',
      args: [{ workspace: workspaceRoot, ideaId: record.idea.idea }],
      tooltip: 'Show the timeline of the idea this implementation is for',
    },
  ];
}

/** The lenses for a file of the project, by its project-relative path; `undefined` for any other file. */
export function lensesForFile(
  relativePath: string,
  text: string,
  workspaceRoot: string,
): LensSpec[] | undefined {
  const plan = PLAN_FILE.exec(relativePath);
  if (plan?.[1]) return planLenses(plan[1], text, workspaceRoot);
  if (RECORD_FILE.test(relativePath)) return recordLenses(text, workspaceRoot);
  return undefined;
}
