import {
  type AcadusWorkspace,
  KnowledgeBaseServiceKey,
  type NavTarget,
  type Trajectory,
  TrajectoryServiceKey,
} from '@acadus/core';
import path from 'node:path';
import { background, TitledNotifier } from '../background';
import { showBranchDiff, type ShowReview } from '../../implementation/branchDiff';
import { ideaChoice } from '../../implementation/flows';

export const TRAJECTORY_TITLE = 'Idea trajectory';

/** What the trajectory flows need from the editor besides the prompts of the workspace. */
export interface TrajectoryFlowEnvironment {
  readonly workspace: AcadusWorkspace;
  /** Show the trajectory in its panel: a new panel, or the open one of the same idea replaced. */
  showTrajectory(trajectory: Trajectory): unknown;
  /** Show a page of the knowledge base tab. */
  openKnowledgeBase(route: string): unknown;
  openFile(absolutePath: string): unknown;
  /** Show an experiment of the project. Resolves with `false` when the project has no such experiment. */
  showExperiment(id: string): boolean | PromiseLike<boolean>;
  /** Open the logs of a run. Resolves with `false` when the run has none. */
  openRunLogs(runId: string): boolean | PromiseLike<boolean>;
  /** Show a diff for reading in the review editor (read-only). */
  showReview: ShowReview;
}

function notifierOf(env: TrajectoryFlowEnvironment): TitledNotifier {
  return new TitledNotifier(env.workspace.platform.prompts, TRAJECTORY_TITLE);
}

/** Read the trajectory of `ideaId` (acadus-kb and the project's files) and show it. */
export async function showIdeaTrajectory(
  env: TrajectoryFlowEnvironment,
  ideaId: string,
): Promise<Trajectory | undefined> {
  const loaded = await background(
    env.workspace.platform.prompts,
    `Reading the trajectory of ${ideaId}`,
    (operation) => env.workspace.get(TrajectoryServiceKey).load(ideaId, operation),
  );
  if (loaded.kind === 'cancelled') return undefined;
  if (loaded.kind === 'failed') {
    void notifierOf(env).notify(loaded.message, 'warning');
    return undefined;
  }
  await env.showTrajectory(loaded.value);
  return loaded.value;
}

/** The idea chooser: the ideas of the knowledge base, or an input box for an id when it lists none. */
export async function chooseIdeaTrajectory(env: TrajectoryFlowEnvironment): Promise<void> {
  const { prompts } = env.workspace.platform;
  const listed = await background(prompts, 'Listing ideas', (operation) =>
    env.workspace.get(KnowledgeBaseServiceKey).ideas(100, operation),
  );
  if (listed.kind === 'cancelled') return;
  const ideas = listed.kind === 'done' ? listed.value : [];
  if (ideas.length === 0) {
    const typed = await prompts.input({
      title: TRAJECTORY_TITLE,
      prompt:
        "The knowledge base lists no ideas. Idea id (the project's own files are still read):",
      placeholder: 'idea-<slug>-<six characters>',
    });
    const id = typed?.trim();
    if (id) await showIdeaTrajectory(env, id);
    return;
  }
  const chosen = await prompts.pick(ideas.map(ideaChoice), { title: TRAJECTORY_TITLE });
  if (chosen) await showIdeaTrajectory(env, chosen.id);
}

/**
 * Idea Trajectory (parity items IDX-32, ACT-18): the idea of the file in `file` when it is a plan, an implementation
 * record or an experiment file, else the idea chooser. `ideaId` skips both.
 */
export async function showTrajectory(
  env: TrajectoryFlowEnvironment,
  options: { ideaId?: string; file?: string } = {},
): Promise<void> {
  if (options.ideaId !== undefined) {
    await showIdeaTrajectory(env, options.ideaId);
    return;
  }
  const fromFile =
    options.file === undefined
      ? undefined
      : await env.workspace.get(TrajectoryServiceKey).ideaOfFile(options.file);
  if (fromFile !== undefined) await showIdeaTrajectory(env, fromFile);
  else await chooseIdeaTrajectory(env);
}

/** Idea Trajectory from a file (parity item ACT-19): the same view, or a message when the file names no idea. */
export async function showTrajectoryForFile(
  env: TrajectoryFlowEnvironment,
  file: string,
): Promise<void> {
  const idea = await env.workspace.get(TrajectoryServiceKey).ideaOfFile(file);
  if (idea === undefined) {
    void notifierOf(env).notify('This file does not name an idea.');
    return;
  }
  await showIdeaTrajectory(env, idea);
}

/** Open what a row of the timeline names (parity items IDX-31, ACT-77). */
export async function openTrajectoryTarget(
  env: TrajectoryFlowEnvironment,
  target: NavTarget,
): Promise<void> {
  const notifier = notifierOf(env);
  switch (target.type) {
    case 'kb-route':
      await env.openKnowledgeBase(target.route);
      return;
    case 'project-file': {
      const file = env.workspace.resolve(target.path);
      const stat = await env.workspace.platform.fs.stat(file).catch(() => undefined);
      if (stat?.type === 'file') await env.openFile(file);
      else void notifier.notify(`${path.basename(file)} is not in the project.`, 'warning');
      return;
    }
    case 'experiment':
      if (!(await env.showExperiment(target.id))) {
        void notifier.notify(
          `Experiment ${target.id} is not in the Experiments tab (it needs the acadus-exp runner).`,
          'warning',
        );
      }
      return;
    case 'run-logs':
      if (!(await env.openRunLogs(target.runId))) {
        void notifier.notify(`Run ${target.runId} has no log files.`);
      }
      return;
    case 'commit-diff': {
      const shown = await showBranchDiff(
        env.workspace,
        env.workspace.root,
        {
          base: target.base,
          head: target.head,
          title: `Idea trajectory: ${target.base.slice(0, 7)}..${target.head.slice(0, 7)}`,
        },
        env.showReview,
      );
      if (shown.kind !== 'shown') {
        void notifier.notify(
          `No changes, or the commits are not in this repository: ${target.base.slice(0, 7)}..${target.head.slice(0, 7)}.`,
          'warning',
        );
      }
      return;
    }
  }
}
