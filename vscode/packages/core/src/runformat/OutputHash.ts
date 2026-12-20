import type { ArtifactDecl } from '../model/provenance';
import { sha256Hash } from '../node/hash';
import { extractValue, formatValue, formatValueStrict, UnsupportedFormatError } from './selectors';

const decoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true });

/** The text of a value file as a selector reads it: UTF-8, with invalid bytes as U+FFFD (a byte order mark stays). */
export function valueFileText(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

/**
 * The formatted value of `artifact` in the file with `bytes`: the form bindings are compared with. `null` when the
 * artifact is not a value with a selector, or the selector finds nothing. Kotlin: `OutputHash.formattedValue`.
 */
export function formattedValueOf(artifact: ArtifactDecl, bytes: Uint8Array): string | null {
  if (artifact.kind !== 'value' || artifact.selector === null || artifact.selector === undefined)
    return null;
  const extracted = extractValue(valueFileText(bytes), artifact.selector);
  if (extracted === null) return null;
  return formatValue(extracted, artifact.format);
}

/**
 * The output hash of one artifact (`docs/agents/exp/run-format.md`, "Outputs hash"): the hash of the file's bytes for a figure
 * or a value without a selector, the hash of the UTF-8 bytes of the formatted value for a value with one. `null` when
 * the file does not exist (`bytes` is `null`), the selector finds nothing, or the format is outside the fixed set.
 * Kotlin: `OutputHash.of`.
 */
export function outputHashOf(artifact: ArtifactDecl, bytes: Uint8Array | null): string | null {
  if (bytes === null) return null;
  if (artifact.kind === 'value' && artifact.selector !== null && artifact.selector !== undefined) {
    const extracted = extractValue(valueFileText(bytes), artifact.selector);
    if (extracted === null) return null;
    let formatted: string;
    try {
      formatted = formatValueStrict(extracted, artifact.format);
    } catch (error) {
      if (error instanceof UnsupportedFormatError) return null;
      throw error;
    }
    return sha256Hash(formatted);
  }
  return sha256Hash(bytes);
}
