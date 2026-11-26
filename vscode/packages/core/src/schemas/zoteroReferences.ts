import { z } from 'zod';

/**
 * One element of `.acadus/zotero-references.json`. Kotlin: `TrackedReference`, with the defaults
 * `libraryId` "0", `libraryIsGroup` false, `libraryName` "My Library". Extra keys are kept: the
 * Kotlin reader refused a file with extra fields and then overwrote it (REF-11); the port accepts
 * them (decision L1).
 */
export const trackedReferenceSchema = z.looseObject({
  zoteroKey: z.string(),
  citeKey: z.string(),
  lastSyncedEntryText: z.string(),
  libraryId: z.string().default('0'),
  libraryIsGroup: z.boolean().default(false),
  libraryName: z.string().default('My Library'),
});

/** The whole file: a JSON array. */
export const zoteroReferencesFileSchema = z.array(trackedReferenceSchema);

export type TrackedReferenceFile = z.infer<typeof trackedReferenceSchema>;
