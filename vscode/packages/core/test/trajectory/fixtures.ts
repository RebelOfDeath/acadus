import { promises as fsp, readFileSync } from 'node:fs';
import path from 'node:path';
import { fixturePath } from '@acadus/test-fixtures';

type Json = Record<string, unknown>;

/**
 * The trajectory of the idea `idea-depth-helps-j2mxzq` as acadus-kb recorded it
 * (`fixtures/plugin-testdata/trajectory`), the events of kinds the recording has none of, and a project whose
 * files tell the same story from the other side: a plan, an implementation record, an experiment with its
 * state file, and a run record for each run the result cites. Kotlin: `TrajectoryFixtures`.
 */
export const IDEA = 'idea-depth-helps-j2mxzq';
export const RESULT = 'result-depth-4-wins-g5jmba';
export const IMPL = 'impl-depth-probe-k3x9q2';
export const PLAN = 'plan-depth-probe-m4n8r1';
export const BASE = '0123456789abcdef0123456789abcdef01234567';
export const HEAD = '89abcdef0123456789abcdef0123456789abcdef';
export const EXPERIMENT = 'sweep';

const testData = (name: string): string => fixturePath('plugin-testdata', 'trajectory', name);

export function recordedKb(): Json {
  return JSON.parse(readFileSync(testData('kb-trajectory-recorded.json'), 'utf8')) as Json;
}

export function recordedResultShow(): string {
  return readFileSync(testData('kb-result-show-recorded.json'), 'utf8');
}

function resultEvent(): Json {
  const events = recordedKb()['events'] as Json[];
  const found = events.find((e) => e['kind'] === 'result');
  if (!found) throw new Error('the recording has no result event');
  return found;
}

/** The ids of the runs the recorded result cites, in order. */
export function runIds(): string[] {
  return (resultEvent()['runs'] as Json[]).map((r) => String(r['ref']).split('/').at(-1) ?? '');
}

/** The recording plus a `session`, a `related-idea`, a `code`, and a `status` event, built from acadus-kb's documented shapes. */
export function extendedKb(): Json {
  const base = recordedKb();
  const extra: Json[] = [
    {
      at: '2026-10-31T19:37:20Z',
      kind: 'session',
      session: 'session-20261031-k3x9q2',
      title: 'Depth and accuracy',
      turns: [{ n: 2, speaker: 't@x.org', at: '2026-10-31T19:37:20Z' }],
      missing: false,
    },
    {
      at: '2026-10-31T19:37:25Z',
      kind: 'related-idea',
      layer: 'local',
      direction: 'ancestor',
      relations: ['derived-from'],
      idea: 'idea-width-helps-a1b2c3',
      title: 'Width helps',
      status: 'tested',
      depth: 1,
      via: IDEA,
      missing: false,
    },
    {
      at: '2026-10-31T19:37:45.521Z',
      kind: 'code',
      implementation: IMPL,
      plan: PLAN,
      idea_ref: `acadus-kb:kb-68tc607npgj4474dg14k6wpw47/${IDEA}@1`,
      base_commit: BASE,
      head_commit: HEAD,
      results: [RESULT],
      run_count: 8,
    },
    {
      at: '2026-10-31T19:40:00Z',
      kind: 'status',
      outcome: 'approved',
      status: 'tested',
      previous: 'draft',
      proposal: '2026-10-31-ideation-status-bxqwxp',
      proposed_by: 't@x.org',
      note: 'Looks right.',
      rationale: null,
    },
  ];
  const events = [...(base['events'] as Json[]), ...extra];
  return { ...base, events, total: events.length };
}

/** `kb` with the events of the given kinds removed. */
export function without(kb: Json, ...kinds: string[]): Json {
  return {
    ...kb,
    events: (kb['events'] as Json[]).filter((e) => !kinds.includes(String(e['kind']))),
  };
}

async function put(base: string, rel: string, text: string): Promise<void> {
  const file = path.join(base, rel);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, text);
}

/** Writes the project side under `base`: the plan, the record, the experiment, and one record per cited run plus the aggregate. */
export async function writeProject(
  base: string,
  ideaId: string = IDEA,
  implementationEnd: string | null = '2026-10-31T19:37:44.900Z',
): Promise<void> {
  await put(
    base,
    `.acadus/plans/${PLAN}.md`,
    `---
id: ${PLAN}
idea: ${ideaId}@1
kb: kb-68tc607npgj4474dg14k6wpw47
status: implemented
created_at: 2026-10-31T19:37:44.200Z
approved_at: 2026-10-31T19:37:44.300Z
approved_by: tester
---

# Depth probe

## Brief

Measure accuracy at two depths.

## Approach

Add a train producer.

## Acceptance criteria

- The producer declares tests.

Smoke configuration:

\`\`\`yaml smoke
producer: train
\`\`\`

## Out of scope

- Nothing beyond the brief.
`,
  );
  await put(
    base,
    `.acadus/implementations/${IMPL}.json`,
    `${JSON.stringify({
      format: 'acadus-implementation/1',
      id: IMPL,
      plan: PLAN,
      idea: { idea: ideaId, version: 1, kb: 'kb-68tc607npgj4474dg14k6wpw47' },
      agent: { job_id: 'job-1', engine: 'fake', model: null },
      branch: `acadus/${PLAN}`,
      base_commit: BASE,
      head_commit: HEAD,
      producers: ['train'],
      checks: [
        { check: 'manifest-valid', status: 'passed', message: null },
        { check: 'smoke-run', status: 'passed', message: 'train-1' },
      ],
      suggestions: [],
      state: 'done',
      created_at: '2026-10-31T19:37:44.600Z',
      ended_at: implementationEnd,
    })}\n`,
  );
  await put(
    base,
    `.acadus/experiments/${EXPERIMENT}.yaml`,
    `id: ${EXPERIMENT}\nproducer: train\ntests: {idea: ${ideaId}, version: 1}\nparams:\n  grid:\n    lr: [0.1, 0.01]\n    depth: [2, 4]\nseeds: {count: 2}\nbudget: {max_runs: 20}\n`,
  );
  await put(
    base,
    `.acadus/experiments/${EXPERIMENT}.state.json`,
    JSON.stringify({
      format: 'acadus-experiment-state/1',
      experiment_id: EXPERIMENT,
      producer: 'train',
      invocation: {
        pid: 1,
        started_at: '2026-10-31T19:37:45.081Z',
        ended_at: '2026-10-31T19:37:51.691Z',
        state: 'done',
      },
      items: runIds().map((id, index) => ({ index, run_id: id, state: 'finished' })),
    }),
  );
  for (const r of resultEvent()['runs'] as Json[]) {
    const id = String(r['ref']).split('/').at(-1) ?? '';
    await runRecord(base, id, 'train', String(r['at']), ideaId, EXPERIMENT);
  }
  await runRecord(
    base,
    'sweep-aggregate-2026-10-31T19-37-52-412',
    'sweep-aggregate',
    '2026-10-31T19:37:52.412Z',
    ideaId,
    EXPERIMENT,
  );
}

export async function runRecord(
  base: string,
  id: string,
  producer: string,
  at: string,
  ideaId: string,
  experiment: string | null,
): Promise<void> {
  const record: Json = {
    schema_version: 2,
    run_id: id,
    producer_id: producer,
    runner: 'acadus-exp',
    state: 'finished',
    state_history: [{ state: 'finished', at }],
    timestamp: at,
    exit_code: 0,
    tests: [{ idea: ideaId, version: 1 }],
    ...(experiment !== null ? { experiment_id: experiment } : {}),
    params: { depth: 2, lr: 0.1 },
    seed: 0,
    produced_at_commit: HEAD,
  };
  await put(base, `.acadus/runs/${id}.json`, JSON.stringify(record));
}

/** A KB trajectory with one event of each of the given kinds at the same instant, for tie-order tests. */
export function sameInstantKb(at: string, ...kinds: string[]): Json {
  return {
    status: 'success',
    idea: { id: IDEA, title: 'Depth helps', status: 'draft', version: 1 },
    events: kinds.map((k) => ({
      at,
      kind: k,
      version: 1,
      statement: 's',
      type: 'hypothesis',
      outcome: 'supports',
      result: 'result-x-aaaaaa',
      runs: [],
    })),
  };
}
