import { z } from 'zod';
import { jsonObjectSchema } from './common';

/** `kind` of an artifact or binding in `graph.json`: the Kotlin enum's serial names. */
export const artifactKindSchema = z.enum(['figure', 'value']);

/**
 * One entry of `fingerprints` in `.acadus/graph.json`. Kotlin: `Fingerprint`. The Kotlin writer
 * leaves out properties that hold their default, so `producedDirty` (false) and `fingerprintVersion`
 * (1) may be absent; `producedAtCommit` and `producedAtIso` are nullable but must be present, as
 * Kotlin's decoder requires. Kotlin decodes entry by entry, so use this schema per entry.
 */
export const fingerprintSchema = z.looseObject({
  producerId: z.string(),
  inputsHash: z.string(),
  outputsHash: z.record(z.string(), z.string()),
  producedAtCommit: z.string().nullable(),
  producedAtIso: z.string().nullable(),
  producedDirty: z.boolean().default(false),
  fingerprintVersion: z.number().int().default(1),
});

const graphArtifactSchema = z.looseObject({
  id: z.string(),
  kind: artifactKindSchema,
  path: z.string(),
  selector: z.string().nullish(),
  format: z.string().nullish(),
});

/** A producer in `graph.json`: default-valued properties may be absent; the output has them filled in. */
export const graphProducerSchema = z.looseObject({
  id: z.string(),
  script: z.string(),
  interpreter: z.string().default('project'),
  inputs: z.array(z.string()).default([]),
  artifacts: z.array(graphArtifactSchema),
  args: z.array(z.string()).default([]),
  env: z.record(z.string(), z.string()).default({}),
  cwd: z.string().nullish(),
  tests: z
    .array(z.looseObject({ kb: z.string().nullish(), idea: z.string(), version: z.number().int() }))
    .default([]),
  run: jsonObjectSchema.nullish(),
  params: jsonObjectSchema.nullish(),
  paramsStyle: z.string().nullish(),
  target: z.string().nullish(),
});

/** A binding in `graph.json`. */
export const graphBindingSchema = z.looseObject({
  artifactId: z.string(),
  manuscriptPath: z.string(),
  startOffset: z.number().int(),
  endOffset: z.number().int(),
  kind: artifactKindSchema,
  renderedText: z.string().nullish(),
});

/**
 * `.acadus/graph.json`, the fingerprint cache (git-ignored, written by the plugin). Only
 * `fingerprints` is read back; producers and bindings are recomputed, so they are optional here. The
 * values of `fingerprints` are left as unknown so that a bad entry does not hide the others: parse
 * each with {@link fingerprintSchema}.
 */
export const graphFileSchema = z.looseObject({
  producers: z.array(graphProducerSchema).optional(),
  bindings: z.array(graphBindingSchema).optional(),
  fingerprints: z.record(z.string(), z.unknown()),
});

/** The file with every fingerprint checked at once (use when one failure may fail the whole read). */
export const graphFileStrictSchema = z.looseObject({
  producers: z.array(graphProducerSchema).optional(),
  bindings: z.array(graphBindingSchema).optional(),
  fingerprints: z.record(z.string(), fingerprintSchema),
});

/** `.acadus/latex-state.json`: written after a successful compile (Kotlin: `LatexState` in `LaTeXPdfSyncService`). */
export const latexStateSchema = z.looseObject({
  compile_inputs_hash: z.string(),
  compiled_at_iso: z.string(),
  pdf_path: z.string(),
});

export type FingerprintEntry = z.infer<typeof fingerprintSchema>;
export type GraphProducerEntry = z.infer<typeof graphProducerSchema>;
export type GraphBindingEntry = z.infer<typeof graphBindingSchema>;
export type GraphFile = z.infer<typeof graphFileStrictSchema>;
export type LatexState = z.infer<typeof latexStateSchema>;
