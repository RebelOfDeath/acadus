import type { AcadusWorkspace } from '../contracts/workspace';
import { ProvenanceGraphServiceKey, StalenessDetectorKey } from '../contracts/services';
import { RunRecordStoreKey } from '../records/RunRecordStore';
import { isGlobInput } from '../graph/glob';
import { FileSystemTree } from '../node/FileSystemTree';
import {
  checkFingerprint,
  currentEnvironmentIdentity,
  CURRENT_FINGERPRINT_VERSION,
  currentInputsHashFor,
  fingerprintServiceOf,
  supportsFingerprintVersion,
} from './fingerprintCapabilities';
import { fingerprintVersionExplanation, staleReasonLabel } from './messages';

/** One artifact line of the report: `<id>: fresh` or `<id>: <reason text>`. */
export interface FreshnessArtifactLine {
  artifactId: string;
  /** `fresh`, or the reason's label (`Input changed`). */
  text: string;
}

/** One row of the input table. */
export interface FreshnessInputRow {
  path: string;
  /** The first 20 characters of the content hash and an ellipsis, or `missing`. */
  hashPrefix: string;
}

/**
 * What Explain Freshness shows for one producer, as data and as the text of the Kotlin dialog. Kotlin:
 * `ui/ExplainFreshnessDialog.kt`. The extension only renders it.
 */
export interface FreshnessReport {
  producerId: string;
  /** `Acadus: Freshness for '<producer>'`. */
  title: string;
  artifacts: FreshnessArtifactLine[];
  /** How the inputs hash stands: the unsupported-version explanation, `MATCH`, or `CHANGED` with both prefixes. */
  inputsLine: string;
  /** The preformatted block of the dialog: the artifact lines, a blank line, then the inputs line. */
  summary: string;
  /** Every non-glob input and the script (sorted), each with the prefix of its current hash. */
  inputs: FreshnessInputRow[];
  fingerprintVersion: number;
  /** The recorded and current inputs hash, or `undefined` where there is none or it cannot be computed. */
  recordedInputsHash: string | undefined;
  currentInputsHash: string | undefined;
  inputsHashMatches: boolean;
  /**
   * A version 1 fingerprint that does not match. Version 1 fingerprints hold the interpreter path and an IDE
   * setting of the machine that recorded them (decision L2), so a mismatch may mean another environment, not
   * a changed input. The report says so and offers regeneration.
   */
  recordedByAnotherEnvironment: boolean;
  /**
   * A version 2 fingerprint that does not match, recorded under another environment identity than the current one
   * (decision L20), for example `python=3.12.10` then and `python=unknown` now. `undefined` otherwise, and when
   * either identity is unknown.
   */
  environmentChange?: { recorded: string; current: string } | undefined;
  /** The text for `recordedByAnotherEnvironment` or `environmentChange`, or `undefined`. Also part of `summary`. */
  environmentNote: string | undefined;
  /** The view should offer to regenerate: a version 1 mismatch or a version this build cannot check. */
  offerRegenerate: boolean;
}

const HASH_PREFIX = 20;

function prefix(hash: string): string {
  return `${hash.slice(0, HASH_PREFIX)}…`;
}

/** Decision L2: the text for a version 1 fingerprint that no longer matches. */
export const VERSION_1_ENVIRONMENT_NOTE =
  'This fingerprint is version 1: it was recorded by an earlier Acadus, possibly in another environment ' +
  '(for example in PyCharm), and version 1 fingerprints include the interpreter path of the machine that ' +
  'recorded them. The mismatch may come from that environment and not from a changed input. Regenerate the ' +
  'artifacts to record a version 2 fingerprint, which does not depend on the machine.';

/** Decision L20: the text for a version 2 fingerprint whose environment identity is not the current one. */
export function environmentChangeNote(recorded: string, current: string): string {
  return (
    `The environment changed since this fingerprint was recorded: it was ${recorded}, and it is ${current} now. ` +
    'The inputs hash covers the environment, so every artifact of this producer counts as changed for that reason ' +
    'alone. Regenerate the artifacts to record the current environment, or select the interpreter that recorded it.'
  );
}

/** The identity the run that wrote `fingerprint` recorded: the record with the same inputs hash. */
async function recordedIdentity(
  workspace: AcadusWorkspace,
  producerId: string,
  inputsHash: string,
): Promise<string | undefined> {
  const store = workspace.tryGet(RunRecordStoreKey);
  if (!store) return undefined;
  try {
    const runs = await store.list({ producerId });
    return runs.find(
      (run) => run.record.inputs_hash === inputsHash && run.record.environment_identity,
    )?.record.environment_identity?.identity;
  } catch {
    return undefined;
  }
}

/**
 * Build the report for `producerId`, or `undefined` when the graph has no such producer. Statuses are
 * computed live, so the report is the ground truth, not the snapshot.
 */
export async function explainFreshness(
  workspace: AcadusWorkspace,
  producerId: string,
): Promise<FreshnessReport | undefined> {
  const graphService = workspace.get(ProvenanceGraphServiceKey);
  const fingerprints = fingerprintServiceOf(workspace);
  const detector = workspace.get(StalenessDetectorKey);
  const graph = graphService.graph();
  const producer = graph.producers.find((p) => p.id === producerId);
  if (!producer) return undefined;
  const fingerprint = graph.fingerprints[producerId];

  const tree = new FileSystemTree(workspace.platform.fs, workspace.root);
  const inputPaths = [
    ...producer.inputs.filter((input) => !isGlobInput(input)),
    ...(producer.script.length > 0 && !producer.inputs.includes(producer.script)
      ? [producer.script]
      : []),
  ].sort();
  const inputs: FreshnessInputRow[] = [];
  for (const inputPath of inputPaths) {
    const hash = await tree.fileHash(inputPath);
    inputs.push({ path: inputPath, hashPrefix: hash === null ? 'missing' : prefix(hash) });
  }

  // The current hash is computed under the rules that recorded the fingerprint, and the match uses the
  // same rule as the staleness detector, so the two never disagree.
  const version = fingerprint?.fingerprintVersion ?? CURRENT_FINGERPRINT_VERSION;
  const supported = supportsFingerprintVersion(fingerprints, version);
  const currentInputsHash = supported
    ? await currentInputsHashFor(fingerprints, producer, version)
    : undefined;
  const recordedInputsHash = fingerprint?.inputsHash;
  // The service says why a version 1 hash does not match (decision L2); without that, a version 1 mismatch
  // is assumed to be the machine's.
  const check =
    fingerprint !== undefined && supported
      ? ((await checkFingerprint(fingerprints, producer, fingerprint)) ?? undefined)
      : undefined;
  const inputsHashMatches =
    fingerprint !== undefined && supported
      ? (check?.matches ?? (await fingerprints.inputsHashMatches(producer, fingerprint)))
      : false;
  const recordedByAnotherEnvironment =
    fingerprint !== undefined &&
    supported &&
    !inputsHashMatches &&
    (check?.recordedByAnotherEnvironment ?? version === 1);
  let inputsLine: string;
  if (!supported) {
    inputsLine = fingerprintVersionExplanation(version);
  } else if (inputsHashMatches) {
    inputsLine = `Inputs hash: MATCH (fingerprint version ${version})`;
  } else {
    inputsLine =
      `Inputs hash CHANGED (fingerprint version ${version})\n` +
      `  Recorded: ${prefix(recordedInputsHash ?? 'N/A')}\n` +
      `  Current:  ${prefix(currentInputsHash && currentInputsHash.length > 0 ? currentInputsHash : 'N/A')}`;
  }
  // Decision L20: a version 2 mismatch where the environment identity differs is named, with both values.
  let environmentChange: { recorded: string; current: string } | undefined;
  if (fingerprint !== undefined && supported && version === 2 && !inputsHashMatches) {
    const recorded = await recordedIdentity(workspace, producerId, fingerprint.inputsHash);
    const current = (await currentEnvironmentIdentity(fingerprints, producer))?.identity;
    if (recorded !== undefined && current !== undefined && recorded !== current) {
      environmentChange = { recorded, current };
    }
  }
  const environmentNote = recordedByAnotherEnvironment
    ? VERSION_1_ENVIRONMENT_NOTE
    : environmentChange
      ? environmentChangeNote(environmentChange.recorded, environmentChange.current)
      : undefined;

  const artifacts: FreshnessArtifactLine[] = [];
  for (const artifact of producer.artifacts) {
    const status = await detector.statusFor(artifact.id, true);
    artifacts.push({
      artifactId: artifact.id,
      text: status.reason === 'NONE' ? 'fresh' : staleReasonLabel(status.reason),
    });
  }
  const statusLines = artifacts.map((line) => `${line.artifactId}: ${line.text}`).join('\n');
  const body = environmentNote ? `${inputsLine}\n\n${environmentNote}` : inputsLine;
  return {
    producerId,
    title: `Acadus: Freshness for '${producerId}'`,
    artifacts,
    inputsLine,
    summary: statusLines.length === 0 ? body : `${statusLines}\n\n${body}`,
    inputs,
    fingerprintVersion: version,
    recordedInputsHash,
    currentInputsHash,
    inputsHashMatches,
    recordedByAnotherEnvironment,
    environmentChange,
    environmentNote,
    offerRegenerate: recordedByAnotherEnvironment || environmentChange !== undefined || !supported,
  };
}
