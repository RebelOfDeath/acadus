import { z } from 'zod';
import { IMPLEMENTATION_FORMAT } from '../model/implementation';
import { GIT_COMMIT, IDEA_ID, KB_ID } from './common';

const NAME = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$/;

/**
 * `.acadus/implementations/<id>.json`, `acadus-implementation/1`, owned by acadus-exp
 * (`docs/agents/exp/implementations.md`, `implementation-1.schema.json`). Snake_case. Keys the format does not
 * name are kept. Kotlin's writer includes every key (nulls as `null`, `format` always, `suggestions`
 * even when empty); its reader fills `suggestions` with `[]` and `idea.kb` with null when absent.
 * Looser than Kotlin: `agent.model` and `check.message` may be missing (acadus-exp's JSON Schema
 * allows that for `message`; Kotlin's reader would refuse both). Stricter: ids, commits, states and
 * check statuses follow acadus-exp's JSON Schema, which every writer meets.
 */
export const implementationRecordSchema = z.looseObject({
  format: z.literal(IMPLEMENTATION_FORMAT).default(IMPLEMENTATION_FORMAT),
  id: z
    .string()
    .regex(/^impl-[a-z0-9-]+-[a-z0-9]{6}$/)
    .max(128),
  plan: z.string().regex(NAME),
  idea: z.looseObject({
    kb: z.string().regex(KB_ID).nullish(),
    idea: z.string().regex(IDEA_ID),
    version: z.number().int().min(1),
  }),
  agent: z.looseObject({
    job_id: z.string().min(1).max(128),
    engine: z.string().min(1).max(64),
    model: z.string().max(128).nullish(),
  }),
  branch: z.string().min(1).max(255),
  base_commit: z.string().regex(GIT_COMMIT),
  head_commit: z.string().regex(GIT_COMMIT).nullable(),
  producers: z.array(z.string().regex(NAME)).max(100),
  checks: z
    .array(
      z.looseObject({
        check: z.string().min(1).max(128),
        status: z.enum(['passed', 'failed', 'skipped']),
        message: z.string().max(2000).nullish(),
      }),
    )
    .max(100),
  suggestions: z.array(z.string().min(1).max(200)).max(100).default([]),
  state: z.enum(['running', 'done', 'failed', 'abandoned']),
  created_at: z.string().min(1).max(64),
  ended_at: z.string().max(64).nullable(),
});

export type ImplementationRecordFile = z.infer<typeof implementationRecordSchema>;
