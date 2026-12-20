import { z } from 'zod';
import { RunState } from '../model/runRecord';
import { dropNullKeys, jsonObjectSchema } from './common';

/**
 * Run records: `.acadus/runs/<run id>.json`, versions 1 and 2 of acadus-exp's `docs/agents/exp/run-format.md`
 * (acadus-exp owns the format). Kotlin: `model/RunRecord.kt` and `RunRecords.parse`.
 *
 * Reading rules the schema applies: a JSON `null` is the same as an absent key (the one exception is
 * `timestamp`, whose key a version 2 record must carry, null or not); unknown keys are kept;
 * `schema_version` absent or 1 is a version 1 record, 2 is version 2, anything else is refused.
 * What stays with the caller: a record needs a `run_id`, and when the key is missing the file name
 * without `.json` stands in for it, so `runRecordFileSchema` lets `run_id` be absent. The defaults
 * of version 1 (`state` derived from the exit code, `runner` `built-in`, `fingerprint_version` 1,
 * `state_history` and `started_at`/`ended_at` from `timestamp` and `duration_ms`) are applied by the
 * reader, not here, so a record round-trips unchanged.
 */

export const runStateSchema = z.enum(RunState.ALL);

/** One `state_history` entry. Kotlin does not check `state` against the list; the schema does. */
export const stateEntrySchema = z.looseObject({ state: runStateSchema, at: z.string() });

export const envSignatureSchema = z.looseObject({
  python_version: z.string().nullish(),
  interpreter_path: z.string().nullish(),
  deps_hash: z.string().nullish(),
});

export const environmentIdentitySchema = z.looseObject({
  kind: z.string(),
  identity: z.string(),
  details: jsonObjectSchema.nullish(),
});

/** A declared artifact as a run record holds it. */
export const recordArtifactSchema = z.looseObject({
  id: z.string(),
  kind: z.enum(['figure', 'value']),
  path: z.string(),
  selector: z.string().nullish(),
  format: z.string().nullish(),
});

/** One `tests` entry of a run record (no id pattern: the record holds what the manifest had). */
export const recordTestSchema = z.looseObject({
  kb: z.string().nullish(),
  idea: z.string(),
  version: z.number().int(),
});

/** The fields both versions share, all optional. */
const sharedFields = {
  producer_id: z.string(),
  run_id: z.string().optional(),
  script: z.string().optional(),
  inputs: z.array(z.string()).optional(),
  artifacts: z.array(recordArtifactSchema).optional(),
  exit_code: z.number().int().optional(),
  env_signature: envSignatureSchema.optional(),
  timestamp: z.string().nullish(),
  duration_ms: z.number().int().optional(),
  stdout_file: z.string().optional(),
  stderr_file: z.string().optional(),
  timed_out: z.boolean().optional(),
  cancelled: z.boolean().optional(),
  inputs_hash: z.string().optional(),
  outputs_hash: z.record(z.string(), z.string()).optional(),
  produced_at_commit: z.string().optional(),
  produced_at: z.string().optional(),
  produced_dirty: z.boolean().optional(),
  in_git: z.boolean().optional(),
  repo_root: z.string().optional(),
  tests: z.array(recordTestSchema).optional(),
  fingerprint_version: z.number().int().optional(),
  target: jsonObjectSchema.optional(),
  job_id: z.string().optional(),
  scheduler_state: z.string().optional(),
  command: z.array(z.string()).optional(),
  cwd: z.string().optional(),
  host_name: z.string().optional(),
  params: jsonObjectSchema.optional(),
  seed: z.number().int().optional(),
  experiment_id: z.string().optional(),
  environment_identity: environmentIdentitySchema.optional(),
  stdout_hash: z.string().optional(),
  stderr_hash: z.string().optional(),
  patch_hash: z.string().optional(),
  started_at: z.string().optional(),
  ended_at: z.string().optional(),
};

/** A version 1 record: no `schema_version` (or 1). Fields added in version 2 are accepted if present. */
export const runRecordV1Schema = z.preprocess(
  (raw) => dropNullKeys(raw, ['timestamp']),
  z.looseObject({
    ...sharedFields,
    schema_version: z.literal(1).optional(),
    runner: z.string().optional(),
    state: z.string().optional(),
    state_history: z.array(z.looseObject({ state: z.string(), at: z.string() })).optional(),
  }),
);

/**
 * A version 2 record as a writer produces it: `schema_version`, `run_id`, `producer_id`, `runner`,
 * `state`, `state_history` and the key `timestamp` (null allowed) are required. Null values of
 * the other keys count as absent. `runner` may be any string, as Kotlin accepts (acadus-exp's JSON
 * Schema lists `acadus-exp` and `built-in`).
 */
export const runRecordV2Schema = z.preprocess(
  (raw) => dropNullKeys(raw, ['timestamp']),
  z.looseObject({
    ...sharedFields,
    schema_version: z.literal(2),
    run_id: z.string().min(1),
    runner: z.string(),
    state: runStateSchema,
    state_history: z.array(stateEntrySchema),
    timestamp: z.string().nullable(),
  }),
);

export type RunRecordV1File = z.infer<typeof runRecordV1Schema>;
export type RunRecordV2File = z.infer<typeof runRecordV2Schema>;

/** The version a raw record declares: 1 when `schema_version` is absent or null, undefined for anything else (not an object, or not 1 or 2). */
export function runRecordVersion(raw: unknown): 1 | 2 | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const version = (raw as Record<string, unknown>)['schema_version'];
  if (version === undefined || version === null) return 1;
  return version === 1 || version === 2 ? version : undefined;
}

/**
 * A raw run record file of version 1 or 2 (the parsed JSON). Dispatches on `schema_version`, applies
 * the "null is absent" rule and checks the fields of that version. `run_id` may be missing in the
 * result of a version 1 file (and in a version 2 file it must be there).
 */
export const runRecordFileSchema = z.unknown().transform((raw, ctx) => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    ctx.addIssue({ code: 'custom', message: 'a run record is a JSON object' });
    return z.NEVER;
  }
  const version = runRecordVersion(raw);
  if (version === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['schema_version'],
      message: `unsupported schema_version ${JSON.stringify((raw as Record<string, unknown>)['schema_version'])}`,
    });
    return z.NEVER;
  }
  const schema = version === 2 ? runRecordV2Schema : runRecordV1Schema;
  const result = schema.safeParse(raw);
  if (!result.success) {
    for (const issue of result.error.issues) {
      ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
    }
    return z.NEVER;
  }
  return result.data;
});

export type RunRecordFile = z.infer<typeof runRecordFileSchema>;
