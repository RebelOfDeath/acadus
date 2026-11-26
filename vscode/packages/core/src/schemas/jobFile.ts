import { z } from 'zod';
import { jsonObjectSchema, jsonValueSchema } from './common';

/**
 * `.acadus/jobs/<run id>.json`: the handle acadus-exp writes for a detached run (scheduler handle and
 * what finalizing needs). acadus-exp owns it (`runstore.py`, `runs.py`). The plugin only checks that
 * a `*.json` file exists, so every key is optional and unknown keys are kept. The producer's lock
 * `<producer id>.lock` lives in the same folder and is not JSON of this shape.
 */
export const jobFileSchema = z.looseObject({
  run_id: z.string().nullish(),
  producer_id: z.string().nullish(),
  owner_pid: z.number().int().nullish(),
  created_at: z.string().nullish(),
  target: jsonObjectSchema.nullish(),
  run_dir: z.string().nullish(),
  code_dir: z.string().nullish(),
  handle: jsonValueSchema.nullish(),
  timeout: z.number().nullish(),
  started_ms: z.number().nullish(),
  cancel_requested_at: z.string().nullish(),
  remote_code: jsonValueSchema.nullish(),
  code: jsonObjectSchema.nullish(),
  producer_decl: jsonObjectSchema.nullish(),
});

export type JobFile = z.infer<typeof jobFileSchema>;
