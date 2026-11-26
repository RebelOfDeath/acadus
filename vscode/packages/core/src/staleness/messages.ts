import type { StaleReason } from '../model/provenance';
import type { ArtifactDecl } from '../model/provenance';

/**
 * The texts of staleness. Kotlin: the `stale.*` keys of `AcadusBundle.properties` and the helpers that map a
 * reason to a text (`reasonText` of the tool window, `wireName` of the MCP tools).
 */

/** Short label of a reason, as the Issues and Provenance views show it. `NONE` has none (empty text). */
export function staleReasonLabel(reason: StaleReason): string {
  switch (reason) {
    case 'INPUT_CHANGED':
      return 'Input changed';
    case 'OUTPUT_MISSING':
      return 'Output file missing';
    case 'NEVER_PRODUCED':
      return 'Never produced';
    case 'VALUE_MISMATCH':
      return 'Value mismatch';
    case 'OUTPUT_DRIFTED':
      return 'Output changed outside Acadus';
    case 'FINGERPRINT_VERSION':
      return 'Fingerprint from a newer Acadus';
    case 'NONE':
      return '';
  }
}

/** Kotlin: `stale.fingerprintVersion.explain`. */
export function fingerprintVersionExplanation(version: number): string {
  return (
    `This fingerprint was written by a newer version of Acadus (fingerprint version ${version}) ` +
    'and cannot be checked here. Regenerate the artifact, or update the plugin.'
  );
}

/** `fresh` for `NONE`, else the reason's name in lower case (`input_changed`). Kotlin: `StaleReason.wireName()`. */
export function staleReasonWireName(reason: StaleReason): string {
  return reason === 'NONE' ? 'fresh' : reason.toLowerCase();
}

/**
 * The manuscript snippet that binds `artifact`, as Declare Artifact copies it to the clipboard. Kotlin:
 * `bindingSnippet` in `mcp/AcadusToolSupport.kt`.
 */
export function bindingSnippet(artifact: Pick<ArtifactDecl, 'id' | 'kind' | 'path'>): string {
  return artifact.kind === 'figure'
    ? `% acadus:figure id=${artifact.id}\n\\includegraphics{${artifact.path}}`
    : `\\acadusvalue{${artifact.id}}`;
}
