import type { AcadusWorkspace } from '../../src/contracts/workspace';
import {
  type ProvenanceGraphService,
  ProvenanceGraphServiceKey,
  type StalenessDetector,
  StalenessDetectorKey,
} from '../../src/contracts/services';
import type { ServiceRegistration } from '../../src/contracts/workspace';
import { registerGitServices } from '../../src/git';
import { registerRecordServices } from '../../src/records';
import { registerGraphServices } from '../../src/graph';
import type { BindingSource } from '../../src/graph/bindingSource';
import { BindingSourceKey } from '../../src/graph/bindingSource';
import { registerManifestServices } from '../../src/manifest';
import type { Fingerprint, Producer } from '../../src/model/provenance';
import {
  FingerprintDetailsKey,
  type FingerprintServiceDetails,
  registerRunFormatServices,
} from '../../src/runformat';
import { registerStalenessServices } from '../../src/staleness';
import { createTestWorkspace, type TestWorkspaceOptions } from '../../src/testing';

/** A binding source that reports fixed bindings, for the value-mismatch cases. */
export function bindingSourceReturning(source: BindingSource): ServiceRegistration {
  return (registry) => registry.register(BindingSourceKey, () => source);
}

export interface ProvenanceProject {
  workspace: AcadusWorkspace;
  graph: ProvenanceGraphService;
  detector: StalenessDetector;
  /** The real fingerprint service of workstream C1. */
  fingerprints: FingerprintServiceDetails;
  platform: ReturnType<typeof createTestWorkspace>['platform'];
}

/**
 * A workspace with the C2 services over the real fingerprint and git services of C1, and the given files
 * (project-relative keys) in memory unless `platform.fs` says otherwise.
 */
export function provenanceProject(
  files: Record<string, string>,
  options: TestWorkspaceOptions & { bindings?: BindingSource } = {},
): ProvenanceProject {
  const root = options.root ?? '/project';
  const absolute: Record<string, string | Uint8Array> = {};
  for (const [relative, content] of Object.entries(files))
    absolute[`${root}/${relative}`] = content;
  const { workspace, platform } = createTestWorkspace({
    ...options,
    root,
    files: { ...absolute, ...options.files },
    registrations: [
      registerGraphServices,
      registerStalenessServices,
      registerManifestServices,
      registerRunFormatServices,
      registerGitServices,
      registerRecordServices,
      ...(options.bindings ? [bindingSourceReturning(options.bindings)] : []),
      ...(options.registrations ?? []),
    ],
  });
  return {
    workspace,
    platform,
    graph: workspace.get(ProvenanceGraphServiceKey),
    detector: workspace.get(StalenessDetectorKey),
    fingerprints: workspace.get(FingerprintDetailsKey),
  };
}

/** What PropagationService records after a run: the fingerprint of the producer as it stands. */
export async function recordFingerprint(
  project: ProvenanceProject,
  producer: Producer,
  overrides: Partial<Fingerprint> = {},
): Promise<Fingerprint> {
  const fingerprint: Fingerprint = {
    producerId: producer.id,
    inputsHash: await project.fingerprints.inputsHash(producer),
    outputsHash: Object.fromEntries(
      (
        await Promise.all(
          producer.artifacts.map(
            async (a) => [a.id, await project.fingerprints.outputHash(a)] as const,
          ),
        )
      ).filter(([, hash]) => hash !== ''),
    ),
    producedAtCommit: 'abc123',
    producedAtIso: '2026-06-21T10:00:00Z',
    producedDirty: false,
    fingerprintVersion: 2,
    ...overrides,
  };
  await project.graph.updateFingerprint(producer.id, fingerprint);
  return fingerprint;
}
