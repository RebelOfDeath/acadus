import { registerConfigServices } from '../../src/config';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CancellationTokenSource, ToolError, createWorkspaceResolver } from '../../src';
import { registerIdeationServices } from '../../src/ideation';
import { registerKbServices } from '../../src/kb';
import { registerOpsServices } from '../../src/ops/register';
import { KbTabOpenerKey } from '../../src/ops/seams';
import { TOOL_HANDLERS } from '../../src/ops/tools';
import { Toolbox } from '../../src/ops/Toolbox';
import { TOOL_SPECS } from '../../src/ops/toolSpecs';
import { TrajectoryOps } from '../../src/ops/TrajectoryOps';
import { discussResultHint, registerTrajectoryServices } from '../../src/trajectory';
import { type KbTestWorkspace, kbWorkspace } from '../kb/support';
import {
  IDEA,
  RESULT,
  extendedKb,
  recordedKb,
  recordedResultShow,
  writeProject,
} from '../trajectory/fixtures';
import { expectResultShape } from './resultShape';

interface Opened {
  routes: string[];
  trajectories: string[];
}

async function setup(options: { sessionSeed?: boolean; ideation?: boolean } = {}) {
  const opened: Opened = { routes: [], trajectories: [] };
  const t = await kbWorkspace({
    fake: {
      version: '2.0.0',
      sessionSeed: options.sessionSeed ?? false,
      ideation: options.ideation ?? true,
    },
    registrations: [
      registerOpsServices,
      registerConfigServices,
      registerKbServices,
      registerTrajectoryServices,
      registerIdeationServices,
      (registry) =>
        registry.register(KbTabOpenerKey, () => ({
          openKnowledgeBase: (route) => void opened.routes.push(route),
          openTrajectory: (id) => void opened.trajectories.push(id),
        })),
    ],
  });
  await mkdir(path.join(t.root, 'literature'), { recursive: true });
  await writeFile(path.join(t.root, 'literature', 'acadus-kb.toml'), '[kb]\nname = "t"\n');
  await mkdir(path.join(t.root, '.acadus'), { recursive: true });
  await writeFile(path.join(t.root, '.acadus', 'manifest.yaml'), 'version: 1\nproducers: []\n');
  await t.fake.setTrajectory(extendedKb());
  return { t, opened, ops: new TrajectoryOps(t.workspace) };
}

async function refused(run: () => Promise<unknown>): Promise<ToolError> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(ToolError);
    return error as ToolError;
  }
  throw new Error('expected a ToolError');
}

/** The plain classes behind `acadus_idea_trajectory` and `acadus_discuss_result`. */
describe('TrajectoryToolsTest', () => {
  it('testTheTrajectoryComesBackAsOneTimelineWithSidesAndTargets', async () => {
    const { t, ops } = await setup();
    await writeProject(t.root);

    const info = await ops.trajectory(IDEA, '', 0, 200);

    expectResultShape('acadus_idea_trajectory', info);
    expect(info.ideaId).toBe(IDEA);
    expect(info.title).toBe('Depth helps');
    expect(info.events).toHaveLength(info.total);
    const code = info.events.filter((e) => e.kind === 'code');
    expect(code).toHaveLength(1);
    expect([...(code[0]?.seenIn ?? [])].sort()).toEqual(['knowledge-base', 'project']);
    expect(code[0]?.targets.some((x) => x.startsWith('file:.acadus/implementations/'))).toBe(true);
    expect(code[0]?.targets.some((x) => x.startsWith('diff:'))).toBe(true);
    expect(info.events.find((e) => e.kind === 'result')?.targets).toEqual([
      `kb:x/ideation/result/${RESULT}`,
      'experiment:sweep',
    ]);
    expect(info.events.find((e) => e.kind === 'run')?.targets[0]?.startsWith('logs:train-')).toBe(
      true,
    );
    expect(info.truncated).toBe(false);
  });

  it('testKindsVersionAndLimitNarrowTheAnswer', async () => {
    const { t, ops } = await setup();
    await writeProject(t.root);

    expect(
      new Set((await ops.trajectory(IDEA, 'result, status', 0, 200)).events.map((e) => e.kind)),
    ).toEqual(new Set(['result', 'status']));
    const limited = await ops.trajectory(IDEA, 'run', 0, 3);
    expect(limited.events).toHaveLength(3);
    expect(limited.truncated).toBe(true);
    expect((await ops.trajectory(IDEA, 'plan', 2, 200)).events).toEqual([]);
    expect((await ops.trajectory(IDEA, 'plan', 1, 200)).events).toHaveLength(1);
  });

  it('keeps the limit between 1 and 500 and ignores empty kinds', async () => {
    const { t, ops } = await setup();
    await writeProject(t.root);
    expect((await ops.trajectory(IDEA, ' , ,', 0, 0)).events).toHaveLength(1);
    expect((await ops.trajectory(IDEA, '', 0, 100000)).events.length).toBeGreaterThan(5);
  });

  it('testAnUnknownKindIsRefusedWithTheChoices', async () => {
    const { ops } = await setup();
    const e = await refused(() => ops.trajectory(IDEA, 'result,banana', 0, 10));
    expect(e.message).toBe(
      "Unknown event kind 'banana'. Use any of: version, grounding, session, related-idea, plan, code, experiment, run, result, status.",
    );
  });

  it('testWithoutAKnowledgeBaseTheNoteSaysSoAndTheProjectSideIsReturned', async () => {
    const { t, ops } = await setup();
    await writeProject(t.root);
    await rm(path.join(t.root, 'literature'), { recursive: true });

    const info = await ops.trajectory(IDEA, '', 0, 200);

    expect(info.notes).toHaveLength(1);
    expect(info.notes[0]).toContain('only what the project holds is shown');
    expect(info.events.every((e) => e.seenIn.join() === 'project')).toBe(true);
  });

  it('testAnIdeaNobodyKnowsIsAnError', async () => {
    const { t, ops } = await setup();
    await t.fake.setTrajectory(recordedKb());
    const e = await refused(() => ops.trajectory('idea-nothing-zzzzzz', '', 0, 10));
    expect(e.message.startsWith('Nothing is known about')).toBe(true);
  });

  it('testAProjectWithoutAcadusIsRefused', async () => {
    const { t, ops } = await setup();
    await rm(path.join(t.root, '.acadus'), { recursive: true });
    expect((await refused(() => ops.trajectory(IDEA, '', 0, 10))).message).toContain(
      'not an Acadus project',
    );
  });

  it('testDiscussStartsASessionAndReturnsTheSeed', async () => {
    const { t, ops } = await setup();
    await t.fake.setResultShow(recordedResultShow());

    const info = await ops.start(RESULT);

    expect(info.sessionId).toBe('session-20261031-fake01');
    expect(info.seeded).toBe(false);
    expect(info.seedSent).toBe(false);
    expect(info.seedText.startsWith(`Result ${RESULT}`)).toBe(true);
    expect(await t.fake.sayCalls()).toEqual([]);
  });

  it('testDiscussRefusesAnIdThatIsNotAResultId', async () => {
    const { t, ops } = await setup();
    expect((await refused(() => ops.start('idea-x-aaaaaa'))).message).toContain('id of a result');
    expect((await refused(() => ops.seedText('RESULT-upper'))).message).toContain('id of a result');
    expect(await t.fake.sessionCalls()).toEqual([]);
  });

  it('testSendingTheSeedAndItsFailure', async () => {
    const { t, ops } = await setup();
    expect(await ops.send('session-20261031-fake01', 'Result x tested y.')).toBeNull();
    expect(await t.fake.sayCalls()).toHaveLength(1);
    expect(await ops.send('session-20261031-fake01', 'FAILSAY')).toBe('the model did not answer');
  });

  it('testTheHintNamesTheTool', () => {
    expect(discussResultHint(RESULT)).toContain(`acadus_discuss_result with resultId ${RESULT}`);
  });

  it('a cancelled operation stops the trajectory read', async () => {
    const { ops } = await setup();
    const source = new CancellationTokenSource();
    source.cancel();
    await expect(
      ops.trajectory(IDEA, '', 0, 10, { progress: { report() {} }, token: source.token }),
    ).rejects.toThrow();
  });
});

describe('Trajectory tools through the toolbox', () => {
  async function box(options: { brave?: boolean; sessionSeed?: boolean; ideation?: boolean } = {}) {
    const s = await setup(options);
    const toolbox = new Toolbox({
      specs: TOOL_SPECS,
      handlers: TOOL_HANDLERS,
      resolver: createWorkspaceResolver(
        () => [s.t.workspace],
        () => undefined,
      ),
      braveMode: () => options.brave === true,
    });
    await s.t.fake.setResultShow(recordedResultShow());
    return { ...s, toolbox, prompts: s.t.platform.prompts };
  }
  const confirmTitles = (t: KbTestWorkspace) =>
    t.platform.prompts.calls
      .filter((c) => c.method === 'confirm')
      .map((c) => (c.args as { title: string }).title);

  it('acadus_idea_trajectory reads under a progress title and opens the tab only when asked', async () => {
    const { toolbox, opened, prompts } = await box();
    const quiet = await toolbox.call('acadus_idea_trajectory', { ideaId: IDEA });
    expect(quiet.isError).toBe(false);
    expectResultShape('acadus_idea_trajectory', JSON.parse(quiet.text));
    expect(prompts.progress[0]?.options.title).toBe('Acadus: reading the trajectory of an idea');
    expect(opened.trajectories).toEqual([]);

    await toolbox.call('acadus_idea_trajectory', { ideaId: ` ${IDEA} `, open: true });
    expect(opened.trajectories).toEqual([IDEA]);
  });

  it('acadus_idea_trajectory with kinds "bogus" errors listing the kinds', async () => {
    const { toolbox } = await box();
    const outcome = await toolbox.call('acadus_idea_trajectory', { ideaId: IDEA, kinds: 'bogus' });
    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain("Unknown event kind 'bogus'");
    expect(outcome.text).toContain('related-idea');
  });

  it('acadus_discuss_result with send false starts a session after one question and returns the seed', async () => {
    const { toolbox, t, opened } = await box();
    t.platform.prompts.willConfirm(true);

    const outcome = await toolbox.call('acadus_discuss_result', { resultId: RESULT });

    expect(outcome.isError).toBe(false);
    const info = JSON.parse(outcome.text) as Record<string, unknown>;
    expectResultShape('acadus_discuss_result', info);
    expect(info['sessionId']).toBe('session-20261031-fake01');
    expect(info['seedSent']).toBe(false);
    expect(confirmTitles(t)).toEqual(['Acadus: start an ideation session about a result']);
    const first = t.platform.prompts.calls[0]?.args as { message: string };
    expect(first.message).toContain(`result '${RESULT}'`);
    expect(first.message).not.toContain('asks to send');
    expect(opened.routes).toEqual(['x/ideation/session/session-20261031-fake01']);
    expect(await t.fake.sayCalls()).toEqual([]);
  });

  it('acadus_discuss_result with send true asks twice, the second time with the cost, then sends', async () => {
    const { toolbox, t } = await box();
    t.platform.prompts.willConfirm(true).willConfirm(true);

    const outcome = await toolbox.call('acadus_discuss_result', { resultId: RESULT, send: true });

    expect(outcome.isError).toBe(false);
    const info = JSON.parse(outcome.text) as Record<string, unknown>;
    expect(info['seedSent']).toBe(true);
    expect(info['message']).toBe('Sent the result as the first turn of session-20261031-fake01.');
    expect(confirmTitles(t)).toEqual([
      'Acadus: start an ideation session about a result',
      'Acadus: send a result to the assistant (calls a model)',
    ]);
    const calls = t.platform.prompts.calls.filter((c) => c.method === 'confirm');
    expect((calls[0]?.args as { message: string }).message).toContain(
      'which you will be asked about separately',
    );
    expect((calls[1]?.args as { message: string }).message).toContain('it costs money: ');
    expect(await t.fake.sayCalls()).toHaveLength(1);
  });

  it('declining the second question leaves the empty session and sends nothing', async () => {
    const { toolbox, t } = await box();
    t.platform.prompts.willConfirm(true).willConfirm(false);
    const outcome = await toolbox.call('acadus_discuss_result', { resultId: RESULT, send: true });
    expect(outcome).toEqual({
      text: 'The user declined: send a result to the assistant (calls a model).',
      isError: true,
    });
    expect(await t.fake.sayCalls()).toEqual([]);
    expect(await t.fake.sessionCalls()).toHaveLength(1);
  });

  it('an existing session gets the seed after one question that names the cost', async () => {
    const { toolbox, t } = await box();
    t.platform.prompts.willConfirm(true);
    const outcome = await toolbox.call('acadus_discuss_result', {
      resultId: RESULT,
      send: true,
      session: ' session-20261031-abc123 ',
    });
    expect(outcome.isError).toBe(false);
    const info = JSON.parse(outcome.text) as Record<string, unknown>;
    expect(info['sessionId']).toBe('session-20261031-abc123');
    expect(info['seedSent']).toBe(true);
    expect(confirmTitles(t)).toEqual(['Acadus: send a result to the assistant (calls a model)']);
    expect(await t.fake.sessionCalls()).toEqual([]);
  });

  it('an existing session without send returns the seed and asks nothing', async () => {
    const { toolbox, t } = await box();
    const outcome = await toolbox.call('acadus_discuss_result', {
      resultId: RESULT,
      session: 'session-x',
    });
    const info = JSON.parse(outcome.text) as { message: string; seedText: string };
    expect(info.message).toBe('Using session session-x.');
    expect(info.seedText.startsWith(`Result ${RESULT}`)).toBe(true);
    expect(confirmTitles(t)).toEqual([]);
  });

  it('a failing turn is reported in the result and not as an error', async () => {
    const { toolbox, t } = await box({ brave: true });
    const outcome = await toolbox.call('acadus_discuss_result', { resultId: RESULT, send: true });
    expect(JSON.parse(outcome.text)).toMatchObject({ success: true, seedSent: true });
    // The fake fails a turn whose text contains FAILSAY.
    const shown = JSON.parse(recordedResultShow()) as Record<string, unknown>;
    await t.fake.setResultShow({ ...shown, statement: 'FAILSAY' });
    const failed = await toolbox.call('acadus_discuss_result', { resultId: RESULT, send: true });
    expect(failed.isError).toBe(false);
    const info = JSON.parse(failed.text) as { success: boolean; message: string };
    expect(info.success).toBe(false);
    expect(info.message).toBe('The turn was not sent: the model did not answer');
  });

  it('a bad id is refused when the session would start, and a knowledge base without ideation before any question', async () => {
    const { toolbox, t } = await box();
    t.platform.prompts.willConfirm(true);
    const bad = await toolbox.call('acadus_discuss_result', { resultId: 'idea-x-aaaaaa' });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain("'resultId' is the id of a result in the knowledge base");
    expect(await t.fake.sessionCalls()).toEqual([]);

    const plain = await box({ ideation: false });
    const outcome = await plain.toolbox.call('acadus_discuss_result', { resultId: RESULT });
    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('ideation');
    expect(confirmTitles(plain.t)).toEqual([]);
  });

  it('is refused in a folder without .acadus with the standard text', async () => {
    const { toolbox, t } = await box({ brave: true });
    await rm(path.join(t.root, '.acadus'), { recursive: true });
    const outcome = await toolbox.call('acadus_idea_trajectory', { ideaId: IDEA });
    expect(outcome.text).toBe(
      'This project is not an Acadus project yet (no .acadus/ directory). Call acadus_initialize_project first.',
    );
  });
});
