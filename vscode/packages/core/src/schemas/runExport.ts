import { z } from 'zod';
import { GIT_COMMIT, jsonObjectSchema } from './common';

const NAME = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$/;
const name = z.string().regex(NAME);
const path = z.string().min(1).max(500);
const part = z.looseObject({ kind: z.string().min(1).max(64) });

/**
 * The `acadus-run/1` and `acadus-run/2` exports (`.acadus/exports/<run id>.json`), read by
 * `acadus-kb ideation result add`. acadus-exp owns the format (`docs/agents/exp/run-format.md`,
 * `acadus-run-2.schema.json`): a file is at most 1,000,000 bytes, which a schema cannot check, and
 * the builder refuses runs that would break these limits. Version 1 has the same keys without the
 * ones added in version 2, which are optional here. Unknown keys are kept.
 */
export const runExportSchema = z.looseObject({
  format: z.enum(['acadus-run/1', 'acadus-run/2']),
  project: name,
  producer: z.looseObject({
    id: name,
    script: path.nullish(),
    inputs: z.array(path).max(1000).nullish(),
    artifacts: z
      .array(
        z.looseObject({
          id: name,
          kind: z.enum(['figure', 'value']),
          path,
          selector: z.string().max(500).nullish(),
          format: z.string().max(100).nullish(),
        }),
      )
      .max(200)
      .nullish(),
  }),
  run: z.looseObject({
    run_id: name,
    exit_code: z.number().int().nullish(),
    timestamp: z.string().max(64).nullish(),
    duration_ms: z.number().int().min(0).nullish(),
    timed_out: z.boolean().nullish(),
    cancelled: z.boolean().nullish(),
    in_git: z.boolean().nullish(),
    repo: z.string().max(500).nullish(),
    env_signature: z
      .looseObject({
        python_version: z.string().max(64).nullish(),
        interpreter_path: z.string().max(500).nullish(),
        deps_hash: z.string().max(256).nullish(),
      })
      .nullish(),
    runner: z.enum(['acadus-exp', 'built-in']).nullish(),
    state: z.enum(['finished', 'failed', 'cancelled']).nullish(),
    experiment_id: z.string().max(128).nullish(),
    environment_identity: z
      .looseObject({
        kind: z.enum(['bare', 'venv', 'uv', 'conda', 'modules', 'docker', 'podman', 'apptainer']),
        identity: z.string().min(1).max(1000),
      })
      .nullish(),
    target: z
      .looseObject({
        name: z.string().max(128).nullish(),
        host: part.nullish(),
        scheduler: part.nullish(),
        environment: part.nullish(),
      })
      .nullish(),
    params: jsonObjectSchema.nullish(),
    seed: z.number().int().nullish(),
    implementation: z
      .looseObject({
        id: z
          .string()
          .regex(/^impl-[a-z0-9-]+-[a-z0-9]{6}$/)
          .max(128),
        plan: name,
        idea: z
          .string()
          .regex(
            /^(acadus-kb:kb-[0-9a-hjkmnp-tv-z]{26}\/)?idea-[a-z0-9-]+-[a-z2-7]{6}@[1-9][0-9]*$/,
          ),
        base_commit: z.string().regex(GIT_COMMIT),
        head_commit: z.string().regex(GIT_COMMIT),
      })
      .nullish(),
  }),
  fingerprint: z.looseObject({
    producerId: z.string().nullish(),
    inputsHash: z.string().min(1).max(256),
    outputsHash: z.record(z.string(), z.string().min(1).max(256)).nullish(),
    producedAtCommit: z.string().regex(GIT_COMMIT).nullable(),
    producedAtIso: z.string().max(64).nullish(),
    producedDirty: z.boolean().nullish(),
    fingerprintVersion: z.union([z.literal(1), z.literal(2)]).nullish(),
    patchHash: z.string().max(256).nullish(),
  }),
  tests: z
    .array(
      z.looseObject({
        kb: z.string().nullish(),
        idea: z.string(),
        version: z.number().int().min(1),
      }),
    )
    .max(100)
    .nullish(),
});

export type RunExport = z.infer<typeof runExportSchema>;
