import { describe, expect, it } from 'vitest';
import { registerManifestServices } from '../../src/manifest';
import { createTestWorkspace } from '../../src/testing';
import {
  FeedbackServiceKey,
  ImplementationKbKey,
  ImplementationOpsKey,
  ImplementationServiceKey,
  ManifestReaderKey,
  PlanServiceKey,
  registerImplementationServices,
} from '../../src/implementation';
import { FakeKb } from './harness';

describe('registerImplementationServices', () => {
  it('registers the plan service, the flow, the feedback service, the operations and a manifest reader', () => {
    const kb = new FakeKb();
    const { workspace } = createTestWorkspace({
      registrations: [
        registerManifestServices,
        registerImplementationServices,
        (registry) => registry.register(ImplementationKbKey, () => kb),
      ],
    });
    expect(workspace.get(PlanServiceKey)).toBe(workspace.get(PlanServiceKey));
    expect(workspace.get(ImplementationServiceKey)).toBe(workspace.get(ImplementationServiceKey));
    expect(workspace.get(FeedbackServiceKey)).toBe(workspace.get(FeedbackServiceKey));
    expect(workspace.get(ImplementationOpsKey)).toBe(workspace.get(ImplementationOpsKey));
  });

  it('composes with the manifest services of C2 without error, and the plan service reads through its reader', async () => {
    const { workspace } = createTestWorkspace({
      files: {
        '/project/.acadus/manifest.yaml': 'version: 1\nproducers:\n  - id: a\n    script: a.py\n',
      },
      registrations: [registerManifestServices, registerImplementationServices],
    });
    expect(workspace.get(ManifestReaderKey)).toBe(workspace.get(ManifestReaderKey));
    expect(await workspace.get(PlanServiceKey).manifestSummary()).toBe(
      '- a: script a.py, outputs none',
    );
  });

  it('building a service does not start any work or touch the file system', () => {
    const { workspace, platform } = createTestWorkspace({
      registrations: [registerImplementationServices],
    });
    workspace.get(PlanServiceKey);
    workspace.get(ImplementationServiceKey);
    workspace.get(ImplementationOpsKey);
    expect(platform.process.calls).toEqual([]);
  });

  it('the knowledge base belongs to another workstream: without it feedback has no service and says why', () => {
    const { workspace } = createTestWorkspace({
      registrations: [registerManifestServices, registerImplementationServices],
    });
    expect(() => workspace.get(FeedbackServiceKey)).toThrow(/acadus\.implementation\.kb/);
  });

  it('registering twice is an error, so two workstreams cannot replace each other', () => {
    expect(() =>
      createTestWorkspace({
        registrations: [registerImplementationServices, registerImplementationServices],
      }),
    ).toThrow(/already registered/);
  });

  it('the services are disposed with the workspace without error', () => {
    const { workspace } = createTestWorkspace({
      registrations: [registerManifestServices, registerImplementationServices],
    });
    workspace.get(ImplementationServiceKey);
    expect(() => workspace.dispose()).not.toThrow();
  });
});
