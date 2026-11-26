import type { AcadusWorkspace } from '../../src/contracts/workspace';
import { FingerprintServiceKey } from '../../src/contracts/services';
import {
  ProvenanceGraphServiceKey,
  StalenessDetectorKey,
  type ProvenanceGraphService,
  type StalenessDetector,
} from '../../src/contracts/services';
import type { Fingerprint, Producer } from '../../src/model/provenance';
import type { ServiceRegistration } from '../../src/contracts/workspace';
import { registerGraphServices } from '../../src/graph';
import { registerManifestServices } from '../../src/manifest';
import { registerStalenessServices } from '../../src/staleness';
import { createTestWorkspace, type TestWorkspaceOptions } from '../../src/testing';
import { SimpleFingerprintService } from './SimpleFingerprintService';
import type { BindingSource } from '../../src/graph/bindingSource';
import { BindingSourceKey } from '../../src/graph/bindingSource';

export const registerSimpleFingerprints: ServiceRegistration = (registry) => {
  registry.register(FingerprintServiceKey, (workspace) => new SimpleFingerprintService(workspace));
};

/** A binding source that reports fixed text, for the value-mismatch cases. */
export function bindingSourceReturning(source: BindingSource): ServiceRegistration {
  return (registry) => registry.register(BindingSourceKey, () => source);
}

export interface ProvenanceProject {
  workspace: AcadusWorkspace;
  graph: ProvenanceGraphService;
  detector: StalenessDetector;
  fingerprints: SimpleFingerprintService;
  platform: ReturnType<typeof createTestWorkspace>['platform'];
}

/** A workspace with the C2 services, the simple fingerprint service and the given files (project-relative keys). */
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
      registerSimpleFingerprints,
      ...(options.bindings ? [bindingSourceReturning(options.bindings)] : []),
      ...(options.registrations ?? []),
    ],
  });
  return {
    workspace,
    platform,
    graph: workspace.get(ProvenanceGraphServiceKey),
    detector: workspace.get(StalenessDetectorKey),
    fingerprints: workspace.get(FingerprintServiceKey) as SimpleFingerprintService,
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
      await Promise.all(
        producer.artifacts.map(
          async (a) => [a.id, await project.fingerprints.outputHash(a)] as const,
        ),
      ),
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
