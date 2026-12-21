import { z } from 'zod';
import { IDEA_ID, KB_ID } from './common';

export { IDEA_ID, KB_ID };

/** At most this many `tests` entries of a producer are used. Kotlin: `ArtifactManifestParser.MAX_TESTS`. */
export const MAX_TESTS = 100;

/**
 * Schemas for the parsed YAML of `.acadus/manifest.yaml`, version 1 and version 2.
 *
 * They accept every document the Kotlin parser reads without reporting a problem, and keep unknown
 * keys (`looseObject`). Kotlin skips a bad producer or artifact entry, reports it and carries on, so
 * the entry schemas are exported on their own: a parser validates `producers` entry by entry and
 * reports each failure, then uses the whole-document schemas for the strict check. Cross-entry rules
 * (duplicate producer ids, duplicate artifact ids, the `_2` suffix on collisions) are the parser's.
 *
 * Where Kotlin silently ignores a value of the wrong type (a non-string `selector`, a non-string
 * item in `inputs`), the schema rejects it. A manifest that is `null` (an empty file) is not an
 * object, so the caller treats it as "no producers" before using these schemas.
 */

const lowerCaseString = (value: unknown): unknown =>
  typeof value === 'string' ? value.toLowerCase() : value;

/** A list of strings, or one string (Kotlin's `parseStringList`). */
const stringOrList = z.union([z.string(), z.array(z.string())]).nullish();

/** One `tests` entry. Kotlin: `parseTests`. `kb` may be null. */
export const manifestTestEntrySchema = z.looseObject({
  idea: z.string().regex(IDEA_ID, 'expected idea-<words>-<6 characters>'),
  version: z.number().int().min(1),
  kb: z.string().regex(KB_ID, 'expected kb- and 26 characters').nullish(),
});

/** One entry of a producer's `artifacts` that declares a single artifact. The `kind` is case-insensitive. */
export const manifestArtifactSchema = z.looseObject({
  id: z.string(),
  kind: z.preprocess(lowerCaseString, z.enum(['figure', 'value'])),
  path: z.string(),
  selector: z.string().nullish(),
  format: z.string().nullish(),
});

/** One entry of `entries` in a `kind: values` shorthand. A non-map entry is skipped by Kotlin, so null is accepted. */
export const manifestValuesEntrySchema = z
  .looseObject({ selector: z.string().nullish(), format: z.string().nullish() })
  .nullable();

/** The `kind: values` shorthand inside `artifacts`: several value artifacts from one file. */
export const manifestValuesShorthandSchema = z.looseObject({
  kind: z.preprocess(lowerCaseString, z.literal('values')),
  path: z.string(),
  prefix: z.string().nullish(),
  entries: z.record(z.string(), manifestValuesEntrySchema),
});

/** An entry of `artifacts`: a single artifact or the `values` shorthand. */
export const manifestArtifactEntrySchema = z.union([
  manifestValuesShorthandSchema,
  manifestArtifactSchema,
]);

/** The producer-level `values:` block. */
export const manifestValuesBlockSchema = z.looseObject({
  path: z.string(),
  artifacts: z
    .array(
      z.looseObject({
        id: z.string(),
        selector: z.string().nullish(),
        format: z.string().nullish(),
      }),
    )
    .nullish(),
});

/** Version 2 `run:` block of kind `python`. */
export const manifestPythonRunSchema = z.looseObject({
  kind: z.literal('python'),
  script: z.string(),
  interpreter: z.string().nullish(),
  args: stringOrList,
});

/** Version 2 `run:` block of kind `r`, `julia`, `matlab`, `octave` or `stata`: the same fields as `python`. */
export const manifestInterpretedRunSchema = z.looseObject({
  kind: z.enum(['r', 'julia', 'matlab', 'octave', 'stata']),
  script: z.string(),
  interpreter: z.string().nullish(),
  args: stringOrList,
});

/** Version 2 `run:` block of any other kind (`command` is the one acadus-exp defines). Kept as written. */
export const manifestOtherRunSchema = z.looseObject({
  kind: z
    .string()
    .refine(
      (kind) => !['python', 'r', 'julia', 'matlab', 'octave', 'stata'].includes(kind),
      'a script block needs a script',
    ),
  argv: z.array(z.string()).nullish(),
  shell: z.string().nullish(),
});

/** The `run:` block of a version 2 producer. */
export const manifestRunBlockSchema = z.union([
  manifestPythonRunSchema,
  manifestInterpretedRunSchema,
  manifestOtherRunSchema,
]);

/** `params_style`. */
export const manifestParamsStyleSchema = z.enum(['args', 'env', 'both']);

const commonProducerFields = {
  id: z.string(),
  interpreter: z.string().nullish(),
  inputs: stringOrList,
  args: stringOrList,
  // Kotlin turns every value into its string form.
  env: z.record(z.string(), z.unknown()).nullish(),
  cwd: z.string().nullish(),
  artifacts: z.array(manifestArtifactEntrySchema).nullish(),
  values: manifestValuesBlockSchema.nullish(),
  tests: z.array(manifestTestEntrySchema).nullish(),
};

/** A producer of a version 1 manifest: `script` is required, the version 2 keys are not allowed. */
export const manifestProducerV1Schema = z
  .looseObject({
    ...commonProducerFields,
    script: z.string(),
  })
  .superRefine((producer, ctx) => {
    for (const key of ['run', 'params', 'params_style', 'target']) {
      if (key in producer) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `'${key}' needs manifest version 2`,
        });
      }
    }
  });

/** A producer of a version 2 manifest: `script` or a `run:` block (the block wins when both are there, which Kotlin reports). */
export const manifestProducerV2Schema = z
  .looseObject({
    ...commonProducerFields,
    script: z.string().nullish(),
    run: manifestRunBlockSchema.nullish(),
    params: z.record(z.string(), z.unknown()).nullish(),
    params_style: manifestParamsStyleSchema.nullish(),
    target: z
      .string()
      .refine((target) => target.trim().length > 0, 'must be a target name')
      .nullish(),
  })
  .superRefine((producer, ctx) => {
    const hasRun = producer.run !== undefined && producer.run !== null;
    const hasScript = producer.script !== undefined && producer.script !== null;
    if (!hasRun && !hasScript) {
      ctx.addIssue({ code: 'custom', path: ['script'], message: "missing 'script' or 'run'" });
    }
    if (hasRun && hasScript) {
      ctx.addIssue({
        code: 'custom',
        path: ['script'],
        message: "has both 'script' and 'run'; 'run' is used",
      });
    }
  });

/** Version 1 manifest document. `producers` may be missing (no problem in Kotlin). */
export const manifestV1Schema = z.looseObject({
  version: z.literal(1),
  project: z.string().nullish(),
  producers: z.array(manifestProducerV1Schema).nullish(),
});

/** Version 2 manifest document, a superset of version 1. */
export const manifestV2Schema = z.looseObject({
  version: z.literal(2),
  project: z.string().nullish(),
  producers: z.array(manifestProducerV2Schema).nullish(),
});

/** A manifest document of version 1 or 2, chosen by `version`. */
export const manifestSchema = z.discriminatedUnion('version', [manifestV1Schema, manifestV2Schema]);

export type ManifestTestEntry = z.infer<typeof manifestTestEntrySchema>;
export type ManifestArtifact = z.infer<typeof manifestArtifactSchema>;
export type ManifestValuesShorthand = z.infer<typeof manifestValuesShorthandSchema>;
export type ManifestProducerV1 = z.infer<typeof manifestProducerV1Schema>;
export type ManifestProducerV2 = z.infer<typeof manifestProducerV2Schema>;
export type ManifestV1 = z.infer<typeof manifestV1Schema>;
export type ManifestV2 = z.infer<typeof manifestV2Schema>;
export type Manifest = z.infer<typeof manifestSchema>;
