import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { NodeFileSystem } from '../../src';
import type { JsonObject } from '../../src/kb/jsonAccess';
import {
  EMPTY_PROJECT_SIDE,
  EVENT_KINDS,
  type EventKind,
  type Trajectory,
  filterTrajectory,
  groundingRoute,
  instantToString,
  joinTrajectory,
  navCommitDiff,
  parseEventInstant,
  readProjectSide,
  trajectoryLines,
} from '../../src/trajectory';
import { tempDir } from '../kb/support';
import {
  BASE,
  EXPERIMENT,
  HEAD,
  IDEA,
  IMPL,
  PLAN,
  RESULT,
  extendedKb,
  recordedKb,
  runIds,
  runRecord,
  sameInstantKb,
  writeProject,
} from './fixtures';

const fs = new NodeFileSystem();
let base = '';

beforeEach(async () => {
  base = await tempDir('acadus-trajectory-');
});

async function joined(
  options: { kb?: JsonObject | undefined; project?: boolean; note?: string } = {},
): Promise<Trajectory> {
  const kb = 'kb' in options ? options.kb : extendedKb();
  if (options.project !== false) await writeProject(base);
  return joinTrajectory(IDEA, kb, options.note, await readProjectSide(fs, base, IDEA));
}

const of = (t: Trajectory, kind: EventKind) => t.events.filter((e) => e.kind === kind);
const only = <T>(items: readonly T[]): T => {
  expect(items).toHaveLength(1);
  return items[0] as T;
};
const routes = (targets: readonly { type: string; route?: string }[]) =>
  targets.map((t) => t.route);

/** The join of acadus-kb's trajectory (recorded) with the project's files. Kotlin: `TrajectoryJoinTest`. */
describe('joinTrajectory', () => {
  it('makes both sides one timeline in time order, with the worked example in sequence', async () => {
    const t = await joined();
    const runs = runIds();

    const order = t.events.map((e) => [e.kind, e.id]);

    // session, related idea, version (the idea exists), grounding, plan, code, experiment, eight runs, the aggregate, result, status.
    expect(order).toEqual([
      ['session', 'session-20261031-k3x9q2'],
      ['related-idea', 'idea-width-helps-a1b2c3'],
      ['version', '1'],
      ['grounding', 'hopper2024firstreader-si3ykn#c1'],
      ['plan', PLAN],
      ['code', IMPL],
      ['experiment', EXPERIMENT],
      ...runs.map((r) => ['run', r]),
      ['run', 'sweep-aggregate-2026-10-31T19-37-52-412'],
      ['result', RESULT],
      ['status', '2026-10-31-ideation-status-bxqwxp'],
    ]);
    const times = t.events.map((e) => e.at ?? Infinity);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(t.title).toBe('Depth helps');
    expect(t.currentVersion).toBe(1);
    expect(t.status).toBe('draft');
  });

  it('shows an implementation seen on both sides as one event enriched from both', async () => {
    const t = await joined();
    const code = only(of(t, 'code'));

    expect(code.sides).toEqual(['kb', 'project']);
    expect(code.inKb && code.inProject).toBe(true);
    // Dated by the project's record (the time of the work), not by the knowledge base's earliest run.
    expect(code.atText).toBe('2026-10-31T19:37:44.600Z');
    expect(code.detail).toContain(`behind 8 runs in ${RESULT}`);
    expect(code.detail).toContain(`branch acadus/${PLAN}`);
    expect(code.detail).toContain('manifest-valid passed');
    expect(code.detail).toContain('smoke-run passed');
    expect(code.detail).toContain(`${BASE.slice(0, 7)}..${HEAD.slice(0, 7)}`);
    expect(code.detail).not.toContain('the knowledge base also saw');
    expect(t.events.filter((e) => e.id === IMPL)).toHaveLength(1);
  });

  it('keeps one event for an experiment and its runs seen on both sides, and adds the knowledge base side', async () => {
    const t = await joined();

    const experiment = only(of(t, 'experiment'));
    expect(experiment.sides).toEqual(['kb', 'project']);
    expect(experiment.detail).toContain(`recorded in ${RESULT}`);
    expect(experiment.detail).toContain('8 of 8 runs finished');
    const runs = of(t, 'run');
    expect(runs).toHaveLength(9);
    for (const r of runs.filter((x) => !x.id?.includes('aggregate'))) {
      expect(r.sides).toEqual(['kb', 'project']);
      expect(r.detail).toContain(`cited by ${RESULT}`);
    }
    // The aggregate is a run of the project that no result cites.
    expect(only(runs.filter((r) => r.id?.includes('aggregate'))).sides).toEqual(['project']);
  });

  it('shows an implementation the project has no record of from the knowledge base alone', async () => {
    const t = await joined({ project: false });
    const code = only(of(t, 'code'));

    expect(code.sides).toEqual(['kb']);
    expect(code.detail).toContain('the project has no record of it');
    expect(code.version).toBe(1);
    expect(t.notes.some((n) => n.startsWith('The project holds no plan'))).toBe(true);
    expect(code.targets).toEqual([navCommitDiff(BASE, HEAD)]);
    // Nothing of the project is invented: no plan, experiment, or project run.
    expect(of(t, 'plan')).toEqual([]);
    expect(of(t, 'experiment')).toEqual([]);
    expect(of(t, 'run')).toEqual([]);
    expect(new Set(t.events.flatMap((e) => e.sides))).toEqual(new Set(['kb']));
  });

  it('shows only the project, with a note, when there is no knowledge base', async () => {
    const t = await joined({ kb: undefined });

    const noKb = t.notes.find((n) => n.includes('No knowledge base'));
    expect(noKb).toContain('only what the project holds');
    expect(new Set(t.events.map((e) => e.kind))).toEqual(
      new Set(['plan', 'code', 'experiment', 'run']),
    );
    expect(new Set(t.events.flatMap((e) => e.sides))).toEqual(new Set(['project']));
    expect(t.title).toBeNull();
    expect(only(of(t, 'code')).detail).not.toContain('behind');
  });

  it('keeps the reason a knowledge base could not be read as the note', async () => {
    const note =
      'The knowledge base gave no trajectory (no idea), so only what the project holds is shown.';
    const t = await joined({ kb: undefined, note });
    expect(t.notes).toEqual([note]);
  });

  it('keeps the note of acadus-kb itself', async () => {
    const t = await joined({ kb: { ...recordedKb(), note: 'No grounding yet.' } });
    expect(t.notes).toContain('No grounding yet.');
  });

  it('orders events with the same instant by the documented kind order', async () => {
    const at = '2026-10-31T10:00:00Z';
    await writeProject(base);
    // The project's plan, record, and experiment also take that instant.
    const swap = async (rel: string, from: string): Promise<void> => {
      const file = path.join(base, rel);
      await writeFile(file, (await readFile(file, 'utf8')).replace(from, at));
    };
    await swap(`.acadus/plans/${PLAN}.md`, '2026-10-31T19:37:44.200Z');
    await swap(`.acadus/implementations/${IMPL}.json`, '2026-10-31T19:37:44.600Z');
    await swap(`.acadus/experiments/${EXPERIMENT}.state.json`, '2026-10-31T19:37:45.081Z');
    await rm(path.join(base, '.acadus/runs'), { recursive: true });
    await runRecord(base, 'train-tie', 'train', at, IDEA, EXPERIMENT);
    const kinds = ['status', 'result', 'related-idea', 'grounding', 'session', 'version'];

    const t = joinTrajectory(
      IDEA,
      sameInstantKb(at, ...kinds),
      undefined,
      await readProjectSide(fs, base, IDEA),
    );

    expect(t.events.map((e) => e.kind)).toEqual([...EVENT_KINDS]);
  });

  it('compares instants as instants and not as text', async () => {
    // "...:09.875Z" is later than "...:09Z", though a string comparison puts it first.
    const kb = sameInstantKb('2026-10-31T10:00:09Z', 'version', 'version');
    const events = kb['events'] as JsonObject[];
    const first = { ...events[0], at: '2026-10-31T10:00:09.875Z', version: 2 };

    const t = joinTrajectory(
      IDEA,
      { ...kb, events: [first, events[1]] },
      undefined,
      EMPTY_PROJECT_SIDE,
    );

    expect(t.events.map((e) => e.version)).toEqual([1, 2]);
  });

  it('sorts a result dated to the second after the aggregate of its experiment', async () => {
    // acadus-kb dates a result to the second; the aggregate it records was made in that second, a few hundred ms later.
    const kb = recordedKb();
    const early = (kb['events'] as JsonObject[]).map((e) =>
      e['kind'] === 'result' ? { ...e, at: '2026-10-31T19:37:52Z' } : e,
    );
    await writeProject(base);

    const t = joinTrajectory(
      IDEA,
      { ...kb, events: early },
      undefined,
      await readProjectSide(fs, base, IDEA),
    );

    expect(t.events.at(-1)?.kind).toBe('result');
    // The time shown is the one acadus-kb gave.
    expect(only(of(t, 'result')).atText).toBe('2026-10-31T19:37:52Z');
    expect(only(of(t, 'result')).at).toBe(Date.parse('2026-10-31T19:37:52Z'));
  });

  it('sorts an event with no parsable time last', async () => {
    const kb = sameInstantKb('not a time', 'version');
    const alone = joinTrajectory(IDEA, kb, undefined, EMPTY_PROJECT_SIDE);
    await writeProject(base);

    const both = joinTrajectory(IDEA, kb, undefined, await readProjectSide(fs, base, IDEA));

    expect(only(alone.events).atText).toBe('not a time');
    expect(both.events.at(-1)?.kind).toBe('version');
    expect(both.events.at(-1)?.at).toBeNull();
  });

  it('names the navigation target of every kind', async () => {
    const t = await joined();

    expect(only(of(t, 'result')).targets).toEqual([
      {
        type: 'kb-route',
        route: `x/ideation/result/${RESULT}`,
        label: 'Result in the knowledge base',
      },
      { type: 'experiment', id: EXPERIMENT, label: `Experiments tab: ${EXPERIMENT}` },
    ]);
    // A claim opens its paper.
    expect(routes(only(of(t, 'grounding')).targets)).toEqual([
      'paper/hopper2024firstreader-si3ykn',
    ]);
    expect(routes(only(of(t, 'session')).targets)).toEqual([
      'x/ideation/session/session-20261031-k3x9q2?turn=2',
    ]);
    expect(routes(only(of(t, 'related-idea')).targets)).toEqual([
      'x/ideation/idea/idea-width-helps-a1b2c3',
    ]);
    expect(only(of(t, 'plan')).targets).toEqual([
      { type: 'project-file', path: `.acadus/plans/${PLAN}.md`, label: 'Plan file' },
    ]);
    expect(only(of(t, 'code')).targets).toEqual([
      {
        type: 'project-file',
        path: `.acadus/implementations/${IMPL}.json`,
        label: 'Implementation record',
      },
      navCommitDiff(BASE, HEAD),
      { type: 'project-file', path: `.acadus/plans/${PLAN}.md`, label: 'Plan file' },
    ]);
    expect(only(of(t, 'experiment')).targets).toEqual([
      { type: 'experiment', id: EXPERIMENT, label: `Experiments tab: ${EXPERIMENT}` },
      {
        type: 'project-file',
        path: `.acadus/experiments/${EXPERIMENT}.yaml`,
        label: 'Experiment file',
      },
    ]);
    expect(of(t, 'run')[0]?.targets).toEqual([
      { type: 'run-logs', runId: runIds()[0], label: `Logs of ${runIds()[0]}` },
    ]);
    expect(navCommitDiff(BASE, HEAD).label).toBe(`Diff ${BASE.slice(0, 7)}..${HEAD.slice(0, 7)}`);
  });

  it('gives a result in an experiment the project does not have no experiment target', async () => {
    const t = await joined({ project: false });
    expect(routes(only(of(t, 'result')).targets)).toEqual([`x/ideation/result/${RESULT}`]);
    expect(only(of(t, 'result')).targets).toHaveLength(1);
  });

  it('maps grounding targets to knowledge base pages', () => {
    expect(groundingRoute('hopper2024firstreader-si3ykn#c1')).toBe(
      'paper/hopper2024firstreader-si3ykn',
    );
    expect(groundingRoute('hopper2024firstreader-si3ykn')).toBe(
      'paper/hopper2024firstreader-si3ykn',
    );
    expect(groundingRoute('pull-request-triage')).toBe('concept/pull-request-triage');
  });

  it('gives a grounding entry of an upstream layer no page to open', async () => {
    const kb = recordedKb();
    const patched = (kb['events'] as JsonObject[]).map((e) =>
      e['kind'] === 'grounding' ? { ...e, layer: 'shared' } : e,
    );
    const t = await joined({ kb: { ...kb, events: patched }, project: false });
    expect(only(of(t, 'grounding')).targets).toEqual([]);
  });

  it('filters by kind and version', async () => {
    const t = await joined();

    expect(new Set(filterTrajectory(t, new Set<EventKind>(['result'])).map((e) => e.kind))).toEqual(
      new Set(['result']),
    );
    expect(filterTrajectory(t)).toHaveLength(t.events.length);
    // Every event of the fixture is about version 1 or names none, so version 1 keeps all of them.
    expect(filterTrajectory(t, undefined, 1)).toHaveLength(t.events.length);
    // Another version drops the events that name version 1 and keeps the ones that name none.
    expect(filterTrajectory(t, undefined, 2).every((e) => e.version !== 1)).toBe(true);
    expect(filterTrajectory(t, undefined, 2).some((e) => e.kind === 'session')).toBe(true);
  });

  it('prints one row per event with the sides named', async () => {
    const t = await joined();
    const line = only(trajectoryLines(t, of(t, 'code')));
    expect(line).toContain(` code v1 [kb+project] Implementation ${IMPL}: `);
    expect(line.startsWith('2026-10-31T19:37:44.600Z code')).toBe(true);
    const projectOnly = trajectoryLines(t, of(t, 'plan'))[0] ?? '';
    expect(projectOnly).toContain(
      ` plan v1 [project] Plan ${PLAN}: Depth probe: implemented, approved by tester`,
    );
    expect(trajectoryLines(t)).toHaveLength(t.events.length);
  });

  it('gives an implementation record that is still running no diff target', async () => {
    await writeProject(base);
    const file = path.join(base, `.acadus/implementations/${IMPL}.json`);
    await writeFile(
      file,
      (await readFile(file, 'utf8'))
        .replace(`"head_commit":"${HEAD}"`, '"head_commit":null')
        .replace('"state":"done"', '"state":"running"'),
    );

    const t = joinTrajectory(IDEA, undefined, undefined, await readProjectSide(fs, base, IDEA));

    const code = only(of(t, 'code'));
    expect(code.targets.some((x) => x.type === 'commit-diff')).toBe(false);
    expect(code.detail).toContain(`from ${BASE.slice(0, 7)}`);
  });

  it('adds the commit ranges the knowledge base saw but the record does not have', async () => {
    const kb = extendedKb();
    const patched = (kb['events'] as JsonObject[]).map((e) =>
      e['kind'] === 'code' ? { ...e, head_commit: 'fedcba9876543210fedcba9876543210fedcba98' } : e,
    );
    const t = await joined({ kb: { ...kb, events: patched } });
    expect(only(of(t, 'code')).detail).toContain(
      `the knowledge base also saw ${BASE.slice(0, 7)}..fedcba9`,
    );
  });

  it('does not join things of another idea', async () => {
    await writeProject(base, 'idea-other-zzzzzz');
    expect((await readProjectSide(fs, base, IDEA)).runs).toEqual([]);
    const other = await readProjectSide(fs, base, 'idea-other-zzzzzz');
    expect(other.plans).toHaveLength(1);
    expect(other.implementations).toHaveLength(1);
    expect(other.experiments).toHaveLength(1);
    expect(other.runs).toHaveLength(9);
    expect((await readProjectSide(fs, base, IDEA)).plans).toEqual([]);
  });

  it('keeps the version of a plan for another version of the idea', async () => {
    await writeProject(base);
    const file = path.join(base, `.acadus/plans/${PLAN}.md`);
    await writeFile(
      file,
      (await readFile(file, 'utf8')).replace(`idea: ${IDEA}@1`, `idea: ${IDEA}@2`),
    );

    const t = joinTrajectory(IDEA, undefined, undefined, await readProjectSide(fs, base, IDEA));

    expect(only(of(t, 'plan')).version).toBe(2);
    expect(filterTrajectory(t, new Set<EventKind>(['plan']), 2)).toHaveLength(1);
    expect(filterTrajectory(t, new Set<EventKind>(['plan']), 1)).toHaveLength(0);
  });

  it('dates an experiment without a state file by its first run, else by its file', async () => {
    await writeProject(base);
    await rm(path.join(base, `.acadus/experiments/${EXPERIMENT}.state.json`));

    const withRuns = only((await readProjectSide(fs, base, IDEA)).experiments);
    expect(instantToString(withRuns.at ?? 0)).toBe('2026-10-31T19:37:45.521Z');
    expect(withRuns.atText).toBe('2026-10-31T19:37:45.521Z');
    expect(withRuns.planned).toBeNull();

    await rm(path.join(base, '.acadus/runs'), { recursive: true });
    const alone = only((await readProjectSide(fs, base, IDEA)).experiments);
    expect(alone.at).not.toBeNull();
    expect(alone.runs).toBe(0);
    const t = joinTrajectory(IDEA, undefined, undefined, await readProjectSide(fs, base, IDEA));
    expect(only(of(t, 'experiment')).detail).toContain('0 runs finished');
  });

  it('skips files it cannot read', async () => {
    await writeProject(base);
    await writeFile(path.join(base, '.acadus/plans/broken.md'), 'not a plan');
    await writeFile(path.join(base, '.acadus/runs/broken.json'), `{ not json ${IDEA}`);
    await writeFile(path.join(base, '.acadus/implementations/broken.json'), '{}');
    await writeFile(path.join(base, '.acadus/experiments/broken.yaml'), `: : ${IDEA}`);

    const side = await readProjectSide(fs, base, IDEA);

    expect(side.plans).toHaveLength(1);
    expect(side.implementations).toHaveLength(1);
    expect(side.experiments).toHaveLength(1);
    expect(side.runs).toHaveLength(9);
  });

  it('copes with a project that has none of the folders', async () => {
    const side = await readProjectSide(fs, base, IDEA);
    expect(side).toEqual(EMPTY_PROJECT_SIDE);
    const t = joinTrajectory(IDEA, undefined, undefined, side);
    expect(t.events).toEqual([]);
    expect(t.notes).toEqual([
      'No knowledge base is connected for this project, so only what the project holds is shown.',
      'The project holds no plan, implementation, experiment, or run for this idea.',
    ]);
  });

  it('reads version 1 run records, with their derived state and the time inside the run id', async () => {
    await mkdir(path.join(base, '.acadus/runs'), { recursive: true });
    const old = (id: string, extra: object) =>
      writeFile(
        path.join(base, `.acadus/runs/${id}.json`),
        JSON.stringify({
          producer_id: 'train',
          exit_code: 0,
          tests: [{ idea: IDEA, version: 3 }],
          ...extra,
        }),
      );
    await old('train-2026-10-31T19-37-45-521', {});
    await old('train-2026-10-31T19-37-46', { exit_code: 2, timestamp: '2026-10-31T19:37:47.000Z' });
    await old('train-2026-10-31T19-37-48-100-2', { timed_out: true, exit_code: 0 });
    await old('train-timeless', { cancelled: true });

    const runs = (await readProjectSide(fs, base, IDEA)).runs;
    const byId = Object.fromEntries(runs.map((r) => [r.runId, r]));

    expect(byId['train-2026-10-31T19-37-45-521']).toMatchObject({
      state: 'finished',
      atText: '2026-10-31T19:37:45.521Z',
      exitCode: 0,
    });
    expect(byId['train-2026-10-31T19-37-46']).toMatchObject({
      state: 'failed',
      atText: '2026-10-31T19:37:47.000Z',
      exitCode: 2,
    });
    expect(byId['train-2026-10-31T19-37-48-100-2']).toMatchObject({
      state: 'failed',
      atText: '2026-10-31T19:37:48.100Z',
    });
    expect(byId['train-timeless']).toMatchObject({ state: 'cancelled', atText: '', at: null });
    const t = joinTrajectory(IDEA, undefined, undefined, { ...EMPTY_PROJECT_SIDE, runs });
    expect(of(t, 'run').at(-1)?.id).toBe('train-timeless');
    expect(of(t, 'run').find((r) => r.id === 'train-2026-10-31T19-37-46')?.detail).toContain(
      'failed (exit 2)',
    );
  });

  it('refuses run records that are not records', async () => {
    await mkdir(path.join(base, '.acadus/runs'), { recursive: true });
    const write = (id: string, record: object) =>
      writeFile(path.join(base, `.acadus/runs/${id}.json`), JSON.stringify(record));
    const tests = [{ idea: IDEA, version: 1 }];
    await write('no-producer', { run_id: 'a', tests });
    await write('bad-version', { schema_version: 3, producer_id: 'p', tests });
    await write('v2-incomplete', {
      schema_version: 2,
      producer_id: 'p',
      run_id: 'v2',
      runner: 'x',
      state: 'finished',
      tests,
    });
    await write('v2-bad-state', {
      schema_version: 2,
      producer_id: 'p',
      run_id: 'v2',
      runner: 'x',
      state: 5,
      state_history: [],
      timestamp: null,
      tests,
    });
    await write('no-tests', { producer_id: 'p' });
    await write('other-idea', { producer_id: 'p', tests: [{ idea: 'idea-x-aaaaaa', version: 1 }] });
    await writeFile(path.join(base, '.acadus/runs/array.json'), `[${JSON.stringify(IDEA)}]`);
    expect((await readProjectSide(fs, base, IDEA)).runs).toEqual([]);
  });

  it('reads a run record without a run id from its file name, and a null as absent', async () => {
    await mkdir(path.join(base, '.acadus/runs'), { recursive: true });
    await writeFile(
      path.join(base, '.acadus/runs/from-file-name.json'),
      JSON.stringify({
        producer_id: 'p',
        run_id: null,
        exit_code: null,
        seed: null,
        params: null,
        tests: [{ idea: IDEA, version: 1, kb: null }],
      }),
    );
    const [run] = (await readProjectSide(fs, base, IDEA)).runs;
    expect(run).toMatchObject({ runId: 'from-file-name', exitCode: 0, seed: null, params: null });
  });

  it('reads parameters and seed into the detail of a run', async () => {
    const t = await joined({ kb: undefined });
    const run = of(t, 'run')[0];
    expect(run?.detail).toBe('finished; experiment sweep; depth=2,lr=0.1; seed 0');
  });

  it('survives a trajectory of the knowledge base with odd shapes', async () => {
    const odd: JsonObject = {
      idea: 'not an object',
      events: [
        'text',
        { kind: 'unknown-kind', at: '2026-10-31T10:00:00Z' },
        { kind: 'version', version: 'two', at: 5, statement: null },
        { kind: 'session', session: 5, turns: 'x' },
        { kind: 'related-idea', relations: 'x', missing: 'true' },
        { kind: 'result', runs: [{ ref: 5 }, 'x'], experiment: 'x' },
        { kind: 'code', implementation: 'impl-lonely-aaaaaa', run_count: 'many' },
        { kind: 'status' },
        { kind: 'grounding' },
      ],
    };
    const t = joinTrajectory(IDEA, odd, undefined, EMPTY_PROJECT_SIDE);
    expect(t.events.length).toBe(7);
    expect(t.title).toBeNull();
    expect(t.events.every((e) => e.sides.length === 1)).toBe(true);
  });

  it('takes every kb event kind of acadus-kb into the timeline once', async () => {
    const t = await joined({ project: false });
    const counts = Object.fromEntries(EVENT_KINDS.map((k) => [k, of(t, k).length]));
    expect(counts).toEqual({
      version: 1,
      grounding: 1,
      session: 1,
      'related-idea': 1,
      plan: 0,
      code: 1,
      experiment: 0,
      run: 0,
      result: 1,
      status: 1,
    });
  });

  it('describes a session that is gone, a derived idea, and a missing idea', async () => {
    const kb = {
      ...recordedKb(),
      events: [
        {
          at: '2026-10-31T19:37:20Z',
          kind: 'session',
          session: 's-1',
          title: null,
          turns: [],
          missing: true,
        },
        {
          at: '2026-10-31T19:37:21Z',
          kind: 'session',
          session: 's-2',
          title: 'Two turns',
          turns: [{ n: 1 }, { n: 4 }],
        },
        {
          at: '2026-10-31T19:37:22Z',
          kind: 'related-idea',
          direction: 'descendant',
          relations: [],
          idea: 'idea-gone-aaaaaa',
          missing: true,
        },
        {
          at: '2026-10-31T19:37:23Z',
          kind: 'related-idea',
          direction: 'ancestor',
          relations: ['a', 'b'],
          idea: 'idea-up-aaaaaa',
          title: 'Up',
          layer: 'shared',
        },
      ],
    };
    const t = await joined({ kb, project: false });
    expect(t.events.map((e) => [e.title, e.detail, e.targets.length])).toEqual([
      ['Session s-1', 'the session record is gone', 0],
      ['Session Two turns', 'cites turns 1, 4', 1],
      ['Led to idea-gone-aaaaaa', 'the idea is gone', 0],
      ['Derives from Up', 'a, b', 0],
    ]);
  });
});

describe('instants', () => {
  it('reads what Instant.parse and OffsetDateTime.parse read', () => {
    expect(parseEventInstant('2026-10-31T19:37:45.521Z')).toBe(
      Date.UTC(2026, 9, 31, 19, 37, 45, 521),
    );
    expect(parseEventInstant('2026-10-31T19:37:45Z')).toBe(Date.UTC(2026, 9, 31, 19, 37, 45));
    expect(parseEventInstant('2026-10-31T19:37Z')).toBe(Date.UTC(2026, 9, 31, 19, 37));
    expect(parseEventInstant('2026-10-31T21:37:45+02:00')).toBe(Date.UTC(2026, 9, 31, 19, 37, 45));
    expect(parseEventInstant('2026-10-31T14:07:45-05:30')).toBe(Date.UTC(2026, 9, 31, 19, 37, 45));
    expect(parseEventInstant('2026-10-31t19:37:45z')).toBe(Date.UTC(2026, 9, 31, 19, 37, 45));
    expect(
      (parseEventInstant('2026-10-31T19:37:45.123456789Z') ?? 0) -
        Date.UTC(2026, 9, 31, 19, 37, 45, 123),
    ).toBeCloseTo(0.456789, 2);
    expect(parseEventInstant('0099-01-01T00:00:00Z')).toBe(Date.parse('0099-01-01T00:00:00Z'));
  });

  it('refuses anything else', () => {
    for (const text of [
      '',
      '  ',
      'not a time',
      '2026-10-31',
      '2026-10-31 19:37:45Z',
      '2026-10-31T19:37:45',
      '2026-13-01T00:00:00Z',
      '2026-02-30T00:00:00Z',
      '2026-10-31T24:00:00Z',
      '2026-10-31T19:60:00Z',
      '2026-10-31T19:37:45+19:00',
      '2026-10-31T19:37:45.Z',
      '2026-10-31T19:37:45.1234567890Z',
    ]) {
      expect(parseEventInstant(text), text).toBeNull();
    }
    expect(parseEventInstant(undefined)).toBeNull();
    expect(parseEventInstant(null)).toBeNull();
    expect(parseEventInstant('2024-02-29T00:00:00Z')).not.toBeNull();
    expect(parseEventInstant('2023-02-29T00:00:00Z')).toBeNull();
  });

  it('prints an instant as the JVM does', () => {
    expect(instantToString(Date.UTC(2026, 9, 31, 19, 37, 45))).toBe('2026-10-31T19:37:45Z');
    expect(instantToString(Date.UTC(2026, 9, 31, 19, 37, 45, 500))).toBe(
      '2026-10-31T19:37:45.500Z',
    );
    expect(instantToString(Date.UTC(2026, 9, 31, 19, 37, 45, 521))).toBe(
      '2026-10-31T19:37:45.521Z',
    );
  });
});
