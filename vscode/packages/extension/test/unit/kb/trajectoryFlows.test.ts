import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type AcadusWorkspace,
  type KbIdeaRow,
  KnowledgeBaseServiceKey,
  type NavTarget,
  type NotifyOptions,
  type Trajectory,
  type TrajectoryService,
  TrajectoryServiceKey,
} from '@acadus/core';
import { createTestWorkspace } from '@acadus/core/testing';
import {
  chooseIdeaTrajectory,
  openTrajectoryTarget,
  showIdeaTrajectory,
  showTrajectory,
  showTrajectoryForFile,
  type TrajectoryFlowEnvironment,
} from '../../../src/kb/trajectory/flows';
import {
  EXPERIMENT,
  IDEA,
  IMPL,
  PLAN,
  extendedKb,
  writeProject,
} from '../../../../core/test/trajectory/fixtures';
import { kbWorkspace, type KbTestWorkspace } from './support';

interface Recorded extends TrajectoryFlowEnvironment {
  shown: Trajectory[];
  routes: string[];
  files: string[];
  experiments: string[];
  logs: string[];
  reviews: { title: string; files: { path: string }[] }[];
  hasExperiment: boolean;
  hasLogs: boolean;
}

function environment(workspace: AcadusWorkspace): Recorded {
  const env: Recorded = {
    workspace,
    shown: [],
    routes: [],
    files: [],
    experiments: [],
    logs: [],
    reviews: [],
    hasExperiment: true,
    hasLogs: true,
    showTrajectory: (trajectory) => void env.shown.push(trajectory),
    openKnowledgeBase: (route) => void env.routes.push(route),
    openFile: (file) => void env.files.push(file),
    showExperiment: (id) => {
      env.experiments.push(id);
      return env.hasExperiment;
    },
    openRunLogs: (id) => {
      env.logs.push(id);
      return env.hasLogs;
    },
    showReview: (request) => {
      env.reviews.push({ title: request.title, files: [...request.files] });
      return Promise.resolve(undefined);
    },
  };
  return env;
}

async function withKb(): Promise<KbTestWorkspace> {
  const t = await kbWorkspace({ fake: { version: '2.0.0' } });
  await mkdir(path.join(t.root, 'literature'), { recursive: true });
  await writeFile(path.join(t.root, 'literature', 'acadus-kb.toml'), '[kb]\nname = "t"\n');
  return t;
}

const messages = (t: { prompts: KbTestWorkspace['prompts'] }): string[] =>
  t.prompts.callsOf('notify').map((c) => (c.args as NotifyOptions).message);

/** A workspace whose trajectory service and knowledge base are scripted. */
function scripted(options: {
  load?: TrajectoryService['load'];
  ideaOfFile?: TrajectoryService['ideaOfFile'];
}) {
  const { workspace, platform } = createTestWorkspace({
    registrations: [
      (registry) =>
        registry.register(TrajectoryServiceKey, () => ({
          load: options.load ?? (() => Promise.reject(new Error('not scripted'))),
          ideaOfFile: options.ideaOfFile ?? (() => Promise.resolve(undefined)),
        })),
    ],
  });
  platform.prompts.lenient();
  return { workspace, prompts: platform.prompts };
}

describe('showing a trajectory', () => {
  it('reads the trajectory of the idea in a cancellable task and shows it', async () => {
    const t = await withKb();
    await writeProject(t.root);
    await t.fake.setTrajectory(extendedKb());
    const env = environment(t.workspace);

    const trajectory = await showIdeaTrajectory(env, IDEA);

    expect(env.shown).toEqual([trajectory]);
    expect(trajectory?.events.some((e) => e.kind === 'plan')).toBe(true);
    expect(t.prompts.progress[0]?.options).toEqual({
      title: `Reading the trajectory of ${IDEA}`,
      cancellable: true,
    });
  });

  it('shows a loading failure as a warning titled Idea trajectory', async () => {
    const { workspace, prompts } = scripted({ load: () => Promise.reject(new Error('boom')) });
    const env = environment(workspace);
    expect(await showIdeaTrajectory(env, IDEA)).toBeUndefined();
    expect(env.shown).toEqual([]);
    expect(prompts.callsOf('notify')[0]?.args).toMatchObject({
      level: 'warning',
      message: 'Idea trajectory: boom',
    });
  });

  it('shows nothing and stays silent when the person cancels the task', async () => {
    const holder: { prompts?: KbTestWorkspace['prompts'] } = {};
    const { workspace, prompts } = scripted({
      load: async () => {
        holder.prompts?.progress.at(-1)?.cancel();
        return {
          ideaId: IDEA,
          title: null,
          status: null,
          currentVersion: null,
          events: [],
          notes: [],
        };
      },
    });
    holder.prompts = prompts;
    const env = environment(workspace);
    await showIdeaTrajectory(env, IDEA);
    expect(env.shown).toEqual([]);
    expect(messages({ prompts })).toEqual([]);
  });

  it('uses the idea of a plan file and does not list ideas', async () => {
    const t = await withKb();
    await writeProject(t.root);
    const env = environment(t.workspace);
    await showTrajectory(env, { file: path.join(t.root, '.acadus', 'plans', `${PLAN}.md`) });
    expect(env.shown[0]?.ideaId).toBe(IDEA);
    expect(t.prompts.callsOf('pick')).toEqual([]);
  });

  it('uses the idea of an implementation record and of an experiment file', async () => {
    const t = await withKb();
    await writeProject(t.root);
    const env = environment(t.workspace);
    await showTrajectory(env, {
      file: path.join(t.root, '.acadus', 'implementations', `${IMPL}.json`),
    });
    await showTrajectory(env, {
      file: path.join(t.root, '.acadus', 'experiments', `${EXPERIMENT}.yaml`),
    });
    expect(env.shown.map((s) => s.ideaId)).toEqual([IDEA, IDEA]);
  });

  it('takes an idea id as it is', async () => {
    const t = await withKb();
    const env = environment(t.workspace);
    await showTrajectory(env, { ideaId: 'idea-trust-probe-l5hip2' });
    expect(env.shown[0]?.ideaId).toBe('idea-trust-probe-l5hip2');
  });

  it('lists the ideas with title, type, status and version when the file names none', async () => {
    const t = await withKb();
    t.prompts.willPick((items) => items[0]?.value);
    const env = environment(t.workspace);
    await showTrajectory(env, { file: path.join(t.root, 'paper', 'main.tex') });
    const items = t.prompts.callsOf('pick')[0]?.args as {
      label: string;
      description: string;
    }[];
    expect(items).toEqual([
      expect.objectContaining({ label: 'Trust probe', description: 'hypothesis, active, v2' }),
    ]);
    expect(t.prompts.callsOf('pick')[0]).toBeDefined();
    expect(env.shown[0]?.ideaId).toBe('idea-trust-probe-l5hip2');
  });

  it('asks for an idea id when the knowledge base lists none, and reads the project anyway', async () => {
    const { workspace, prompts } = workspaceWithKbAndTrajectory([]);
    prompts.willInput('  idea-typed-abcdef ');
    const env = environment(workspace);
    await chooseIdeaTrajectory(env);
    expect((prompts.callsOf('input')[0]?.args as { prompt: string }).prompt).toBe(
      "The knowledge base lists no ideas. Idea id (the project's own files are still read):",
    );
    expect(env.shown[0]?.ideaId).toBe('idea-typed-abcdef');
  });

  it('asks for an id also when the list cannot be read, and shows nothing for an empty answer', async () => {
    const { workspace, prompts } = workspaceWithKbAndTrajectory(new Error('no ideation'));
    prompts.willInput('   ');
    const env = environment(workspace);
    await chooseIdeaTrajectory(env);
    expect(prompts.callsOf('input')).toHaveLength(1);
    expect(env.shown).toEqual([]);
  });

  it('says a file names no idea', async () => {
    const t = await withKb();
    await mkdir(path.join(t.root, '.acadus', 'plans'), { recursive: true });
    const env = environment(t.workspace);
    await showTrajectoryForFile(env, path.join(t.root, '.acadus', 'manifest.yaml'));
    expect(messages(t)).toEqual(['Idea trajectory: This file does not name an idea.']);
    expect(env.shown).toEqual([]);
  });
});

function workspaceWithKbAndTrajectory(ideas: KbIdeaRow[] | Error) {
  const { workspace, platform } = createTestWorkspace({
    registrations: [
      (registry) =>
        registry.register(TrajectoryServiceKey, () => ({
          load: (ideaId) =>
            Promise.resolve({
              ideaId,
              title: null,
              status: null,
              currentVersion: null,
              events: [],
              notes: [],
            }),
          ideaOfFile: () => Promise.resolve(undefined),
        })),
      (registry) => {
        // The knowledge base service of the flow: only `ideas` is used.
        registry.register(
          KnowledgeBaseServiceKey,
          () =>
            ({
              ideas: () =>
                ideas instanceof Error ? Promise.reject(ideas) : Promise.resolve(ideas),
            }) as never,
        );
      },
    ],
  });
  platform.prompts.lenient();
  return { workspace, prompts: platform.prompts };
}

describe('opening a target of a row (IDX-31)', () => {
  it('opens a knowledge base page in the tab', async () => {
    const t = await withKb();
    const env = environment(t.workspace);
    await openTrajectoryTarget(env, { type: 'kb-route', route: 'paper/lovelace2024', label: 'x' });
    expect(env.routes).toEqual(['paper/lovelace2024']);
  });

  it('opens a project file, and warns when it is not in the project', async () => {
    const t = await withKb();
    await writeProject(t.root);
    const env = environment(t.workspace);
    await openTrajectoryTarget(env, {
      type: 'project-file',
      path: `.acadus/plans/${PLAN}.md`,
      label: 'x',
    });
    expect(env.files).toEqual([path.join(t.root, '.acadus', 'plans', `${PLAN}.md`)]);
    await openTrajectoryTarget(env, { type: 'project-file', path: 'scripts/gone.py', label: 'x' });
    expect(env.files).toHaveLength(1);
    expect(messages(t)).toEqual(['Idea trajectory: gone.py is not in the project.']);
    expect(t.prompts.callsOf('notify')[0]?.args).toMatchObject({ level: 'warning' });
  });

  it('does not open a directory as a file', async () => {
    const t = await withKb();
    await mkdir(path.join(t.root, 'scripts'), { recursive: true });
    const env = environment(t.workspace);
    await openTrajectoryTarget(env, { type: 'project-file', path: 'scripts', label: 'x' });
    expect(env.files).toEqual([]);
    expect(messages(t)[0]).toContain('is not in the project');
  });

  it('shows an experiment, and warns when the project has none by that name', async () => {
    const t = await withKb();
    const env = environment(t.workspace);
    await openTrajectoryTarget(env, { type: 'experiment', id: 'sweep', label: 'x' });
    expect(env.experiments).toEqual(['sweep']);
    expect(messages(t)).toEqual([]);
    env.hasExperiment = false;
    await openTrajectoryTarget(env, { type: 'experiment', id: 'gone', label: 'x' });
    expect(t.prompts.callsOf('notify')[0]?.args).toMatchObject({
      level: 'warning',
      message:
        'Idea trajectory: Experiment gone is not in the Experiments tab (it needs the acadus-exp runner).',
    });
  });

  it('opens the logs of a run, and says when a run has none', async () => {
    const t = await withKb();
    const env = environment(t.workspace);
    await openTrajectoryTarget(env, { type: 'run-logs', runId: 'train-1', label: 'x' });
    expect(messages(t)).toEqual([]);
    env.hasLogs = false;
    await openTrajectoryTarget(env, { type: 'run-logs', runId: 'train-2', label: 'x' });
    expect(messages(t)).toEqual(['Idea trajectory: Run train-2 has no log files.']);
  });

  it('warns for a commit range that is not in the repository', async () => {
    const t = await withKb();
    const env = environment(t.workspace);
    const target: NavTarget = {
      type: 'commit-diff',
      base: '0123456789abcdef0123456789abcdef01234567',
      head: '89abcdef0123456789abcdef0123456789abcdef',
      label: 'x',
    };
    await openTrajectoryTarget(env, target);
    expect(env.reviews).toEqual([]);
    expect(messages(t)).toEqual([
      'Idea trajectory: No changes, or the commits are not in this repository: 0123456..89abcde.',
    ]);
  });
});
