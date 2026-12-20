import { z } from 'zod';
import { IDEA_ID, KB_ID, jsonObjectSchema } from './common';

/** The `format` of an experiment state file. */
export const EXPERIMENT_STATE_FORMAT = 'acadus-experiment-state/1';
/** The `format` of `aggregate.json`. */
export const AGGREGATE_FORMAT = 'acadus-aggregate/1';
/** The `format` of a pinned run file (Kotlin: `ExperimentValues.PINNED_FORMAT`). */
export const PINNED_RUN_FORMAT = 'acadus-promoted-run/1';

const testRef = z.looseObject({
  kb: z.string().nullish(),
  idea: z.string(),
  version: z.number().int(),
});

/** One planned run in an experiment state file. */
export const experimentStateItemSchema = z.looseObject({
  index: z.number().int().nullish(),
  configuration: z.string().nullish(),
  config_id: z.string().nullish(),
  params: jsonObjectSchema.nullish(),
  seed: z.number().int().nullish(),
  run_id: z.string().nullish(),
  /** `pending`, `queued`, `running`, `finished`, `failed`, `cancelled` or `lost`. */
  state: z.string(),
  reused: z.boolean().nullish(),
  /** The numbers of the producer's value artifacts for this run. */
  values: z.record(z.string(), z.number()).nullish(),
  error: z.string().nullish(),
  job_id: z.string().nullish(),
  scheduler_state: z.string().nullish(),
  scheduler_detail: z.string().nullish(),
});

/** The latest driver invocation of an experiment. The plugin reads `state`, `ended_at` and `started_at`. */
export const experimentInvocationSchema = z.looseObject({
  pid: z.number().int().nullish(),
  started_at: z.string().nullish(),
  ended_at: z.string().nullish(),
  /** `running` while a driver works. */
  state: z.string().nullish(),
  stopped: z.string().nullish(),
  rerun: z.boolean().nullish(),
  started_runs: z.number().int().nullish(),
  deadline: z.union([z.string(), z.number()]).nullish(),
});

/**
 * `.acadus/experiments/<id>.state.json` (`acadus-experiment-state/1`, acadus-exp, local and git-ignored).
 * Kotlin reads only `invocation.state`, `invocation.ended_at`, `invocation.started_at` and
 * `items[].state`, and tolerates a missing `invocation` or `items`; the schema does too.
 * `format` is present in files written by acadus-exp.
 */
export const experimentStateSchema = z.looseObject({
  format: z.string().nullish(),
  experiment_id: z.string().nullish(),
  producer: z.string().nullish(),
  description: z.string().nullish(),
  target: z.string().nullish(),
  tests: z.array(testRef).nullish(),
  commit: z.string().nullish(),
  dirty: z.boolean().nullish(),
  patch_hash: z.string().nullish(),
  concurrency: z.number().int().nullish(),
  budget: z
    .looseObject({
      max_runs: z.number().int().nullish(),
      max_hours: z.number().nullish(),
    })
    .nullish(),
  seeds: z.array(z.number().int()).nullish(),
  invocation: experimentInvocationSchema.nullish(),
  items: z.array(experimentStateItemSchema).nullish(),
});

/** Statistics of one metric in an aggregate. `std` is null for a single run. */
export const aggregateMetricSchema = z.looseObject({
  n: z.number().int(),
  mean: z.number().nullish(),
  std: z.number().nullish(),
  min: z.number().nullish(),
  max: z.number().nullish(),
  run_ids: z.array(z.string()).nullish(),
});

const metricMap = z.record(z.string(), aggregateMetricSchema);

/** `.acadus/experiments/<id>/aggregate.json` (`acadus-aggregate/1`): the numbers of `experiment compare`, no timestamp. */
export const aggregateSchema = z.looseObject({
  format: z.literal(AGGREGATE_FORMAT),
  experiment_id: z.string(),
  producer: z.string().nullish(),
  commit: z.string().nullish(),
  target: z.string().nullish(),
  tests: z.array(testRef).nullish(),
  seeds: z.array(z.number().int()).nullish(),
  metrics: z.array(z.string()).nullish(),
  configurations: z
    .array(
      z.looseObject({
        id: z.string(),
        key: z.string().nullish(),
        params: jsonObjectSchema.nullish(),
        runs: z.record(z.string(), z.number().int()).nullish(),
        run_ids: z.array(z.string()).nullish(),
        metrics: metricMap.nullish(),
      }),
    )
    .nullish(),
  /** Configuration id to metric name to statistics: what value artifacts select with `$.by_id...`. */
  by_id: z.record(z.string(), metricMap).nullish(),
});

/**
 * `.acadus/experiments/<id>/runs/<run id>.json`, the file the plugin writes when one run's number is
 * promoted to a manuscript value (`acadus-promoted-run/1`): `values` is what the artifact selects
 * with `$.values.<metric>`. Pretty-printed with a trailing newline.
 */
export const pinnedRunSchema = z.looseObject({
  format: z.literal(PINNED_RUN_FORMAT),
  experiment_id: z.string(),
  run_id: z.string(),
  configuration: z.string().nullish(),
  config_id: z.string().nullish(),
  seed: z.number().int().nullish(),
  params: jsonObjectSchema.nullish(),
  commit: z.string().nullish(),
  ended_at: z.string().nullish(),
  values: z.record(z.string(), z.number()),
});

/** An idea version an experiment definition tests (acadus-exp's `experiment-1.schema.json`). */
const definitionTest = z.looseObject({
  kb: z.string().regex(KB_ID).nullish(),
  idea: z.string().regex(IDEA_ID),
  version: z.number().int().min(1),
});

/**
 * `.acadus/experiments/<id>.yaml` as parsed YAML (acadus-exp's `experiment-1.schema.json`). acadus-exp
 * validates it; the plugin reads the producer and `tests` for the trajectory. Unknown keys are kept
 * here (acadus-exp's own schema forbids them).
 */
export const experimentDefinitionSchema = z.looseObject({
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/),
  description: z.string().nullish(),
  producer: z.string().min(1),
  tests: z.union([definitionTest, z.array(definitionTest)]).nullish(),
  params: z
    .looseObject({
      grid: z.record(z.string(), z.array(z.unknown()).min(1)).nullish(),
      list: z.array(jsonObjectSchema).min(1).nullish(),
    })
    .nullish(),
  seeds: z
    .union([
      z.array(z.number().int().min(0)).min(1).max(1000),
      z.looseObject({
        count: z.number().int().min(1).max(1000),
        start: z.number().int().min(0).nullish(),
      }),
    ])
    .nullish(),
  target: z.string().min(1).nullish(),
  concurrency: z.number().int().min(1).max(256).nullish(),
  budget: z.looseObject({
    max_runs: z.number().int().min(1),
    max_hours: z.number().positive().nullish(),
  }),
});

export type ExperimentState = z.infer<typeof experimentStateSchema>;
export type ExperimentStateItem = z.infer<typeof experimentStateItemSchema>;
export type Aggregate = z.infer<typeof aggregateSchema>;
export type PinnedRun = z.infer<typeof pinnedRunSchema>;
export type ExperimentDefinition = z.infer<typeof experimentDefinitionSchema>;
