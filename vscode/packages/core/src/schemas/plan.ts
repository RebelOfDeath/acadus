import { z } from 'zod';
import { PLAN_STATUSES } from '../model/implementation';

/** `plan-<slug>-<6 characters>`. Kotlin: `Plan.ID`. */
export const PLAN_ID = /^plan-[a-z0-9-]+-[a-z0-9]{6}$/;
/** `<idea id>@<version>`, version 1 or more. Kotlin: the idea regex in `Plan.parse`. */
export const PLAN_IDEA_REF = /^(idea-[a-z0-9-]+-[a-z2-7]{6})@([1-9][0-9]*)$/;

/**
 * The YAML front matter of `.acadus/plans/<id>.md` as a parsed object (the text between the two
 * `---` lines). Kotlin: `Plan.parse`. Timestamps may come back from a YAML library as `Date`
 * objects (SnakeYAML does); the schema takes a string or a Date and leaves the conversion to the
 * reader. `approved_by` is read through `toString` in Kotlin and the text `null` means none, so a
 * number or a string is accepted. Unknown keys are kept.
 */
export const planFrontMatterSchema = z.looseObject({
  id: z.string().regex(PLAN_ID, 'expected plan-<slug>-<6 characters>'),
  idea: z.string().regex(PLAN_IDEA_REF, 'expected <idea id>@<version>'),
  kb: z.string().nullish(),
  status: z.enum(PLAN_STATUSES as [string, ...string[]]),
  created_at: z.union([z.string(), z.date()]).nullish(),
  approved_at: z.union([z.string(), z.date()]).nullish(),
  approved_by: z.union([z.string(), z.number()]).nullish(),
});

/**
 * The `yaml smoke` block of a plan: the run that decides whether an implementation works. `producer`
 * must be non-blank; `params` values are read as text in Kotlin, so any scalar is accepted.
 */
export const planSmokeSchema = z.looseObject({
  producer: z
    .string()
    .refine((producer) => producer.trim().length > 0, 'the smoke configuration needs a producer'),
  target: z.string().nullish(),
  params: z.record(z.string(), z.unknown()).nullish(),
});

export type PlanFrontMatter = z.infer<typeof planFrontMatterSchema>;
export type PlanSmoke = z.infer<typeof planSmokeSchema>;
