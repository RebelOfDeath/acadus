import type { ExplainFreshnessData } from '@acadus/webview-ui/src/forms/types';

/** Text of each stale reason, from the plugin's message bundle (`stale.*`). */
export const STALE_REASON_TEXT = {
  NONE: 'fresh',
  INPUT_CHANGED: 'Input changed',
  OUTPUT_MISSING: 'Output file missing',
  NEVER_PRODUCED: 'Never produced',
  VALUE_MISMATCH: 'Value mismatch',
  OUTPUT_DRIFTED: 'Output changed outside Acadus',
  FINGERPRINT_VERSION: 'Fingerprint from a newer Acadus',
} as const;

export type StaleReasonName = keyof typeof STALE_REASON_TEXT;

/** `stale.fingerprintVersion.explain` with its version. */
export function fingerprintVersionExplanation(version: number): string {
  return `This fingerprint was written by a newer version of Acadus (fingerprint version ${version}) and cannot be checked here. Regenerate the artifact, or update the plugin.`;
}

/** The first 20 characters of a hash followed by an ellipsis, as the plugin shows hashes. */
export function hashPrefix(hash: string): string {
  return `${[...hash].slice(0, 20).join('')}…`;
}

export interface FreshnessInput {
  producerId: string;
  /** One entry per artifact of the producer, in manifest order, with the live status. */
  artifacts: readonly { id: string; reason: StaleReasonName }[];
  /** Fingerprint version of the record (the current version when no fingerprint was recorded). */
  version: number;
  /** Whether this Acadus can check fingerprints of that version. */
  supported: boolean;
  /** Whether the current inputs hash matches the recorded one under the rules of that version. */
  inputsMatch: boolean;
  /** The recorded inputs hash, or `N/A`. */
  recordedInputsHash: string;
  /** The current inputs hash, or `N/A`. */
  currentInputsHash: string;
  /** Non-glob inputs and the script, sorted, with the full current content hash or `missing`. */
  inputs: readonly { path: string; hash: string }[];
}

/**
 * The content of the Explain Freshness view, built the way `ExplainFreshnessDialog` builds its label and
 * table (PRV-33): a line per artifact, a blank line, then the inputs line; and the table of inputs with the
 * first 20 characters of each hash.
 */
export function explainFreshness(input: FreshnessInput): ExplainFreshnessData {
  const inputsLine = !input.supported
    ? fingerprintVersionExplanation(input.version)
    : input.inputsMatch
      ? `Inputs hash: MATCH (fingerprint version ${input.version})`
      : `Inputs hash CHANGED (fingerprint version ${input.version})\n  Recorded: ${hashPrefix(input.recordedInputsHash)}\n  Current:  ${hashPrefix(input.currentInputsHash)}`;
  const statusLines = input.artifacts.map((a) => `${a.id}: ${STALE_REASON_TEXT[a.reason]}`).join('\n');
  return {
    producerId: input.producerId,
    text: statusLines === '' ? inputsLine : `${statusLines}\n\n${inputsLine}`,
    inputs: input.inputs.map((i) => ({ path: i.path, hash: hashPrefix(i.hash) })),
  };
}

/**
 * The input paths the table lists: the producer's inputs without glob patterns (`*`, `?`, `[`), plus the
 * script when it is not already an input, sorted.
 */
export function freshnessInputPaths(producer: { inputs: readonly string[]; script: string }): string[] {
  const paths = producer.inputs.filter((path) => ![...path].some((c) => c === '*' || c === '?' || c === '['));
  if (producer.script !== '' && !producer.inputs.includes(producer.script)) paths.push(producer.script);
  // The Kotlin list is sorted with String's natural order (UTF-16 code units).
  return paths.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}
