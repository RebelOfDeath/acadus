import { describe, expect, it } from 'vitest';
import { createTestWorkspace } from '../../src/testing';
import {
  BasicManifestReader,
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
        registerImplementationServices,
        (registry) => registry.register(ImplementationKbKey, () => kb),
      ],
    });
    expect(workspace.get(PlanServiceKey)).toBe(workspace.get(PlanServiceKey));
    expect(workspace.get(ImplementationServiceKey)).toBe(workspace.get(ImplementationServiceKey));
    expect(workspace.get(FeedbackServiceKey)).toBe(workspace.get(FeedbackServiceKey));
    expect(workspace.get(ImplementationOpsKey)).toBe(workspace.get(ImplementationOpsKey));
    expect(workspace.get(ManifestReaderKey)).toBeInstanceOf(BasicManifestReader);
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
    const { workspace } = createTestWorkspace({ registrations: [registerImplementationServices] });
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
    const { workspace } = createTestWorkspace({ registrations: [registerImplementationServices] });
    workspace.get(ImplementationServiceKey);
    expect(() => workspace.dispose()).not.toThrow();
  });
});
