import type { ServiceRegistration } from '../contracts/workspace';
import { BasicManifestReader } from './basicManifestReader';
import { FeedbackService, FeedbackServiceKey } from './feedback';
import { GitWork } from './gitWork';
import { ImplementationServiceImpl, ImplementationServiceKey } from './implementationService';
import { ImplementationOps, ImplementationOpsKey } from './ops';
import { PlanServiceImpl, PlanServiceKey } from './planService';
import { ImplementationKbKey, ManifestReaderKey } from './seams';

/**
 * Registers the services of the implementation area: plans, the implement flow, feedback, and the operations
 * behind the seven `acadus_*` plan and implementation tools.
 *
 * It also registers {@link BasicManifestReader} under `ManifestReaderKey`, a stand-in for the manifest parser of
 * workstream C2. The knowledge base (`ImplementationKbKey`) and the smoke run's backends (`SmokeBackendsKey`)
 * belong to other workstreams: whoever composes the workspace registers them. Without `ImplementationKbKey`,
 * the services that read an idea or file a proposal fail with the workspace's "no registration" error.
 */
export const registerImplementationServices: ServiceRegistration = (registry) => {
  registry.register(ManifestReaderKey, () => new BasicManifestReader());
  registry.register(PlanServiceKey, (workspace) => new PlanServiceImpl(workspace));
  registry.register(
    ImplementationServiceKey,
    (workspace) => new ImplementationServiceImpl(workspace),
  );
  registry.register(FeedbackServiceKey, (workspace) => {
    const git = new GitWork(workspace.platform.process, workspace.root);
    return new FeedbackService(workspace.get(ImplementationKbKey), () => git.userEmail());
  });
  registry.register(ImplementationOpsKey, (workspace) => new ImplementationOps(workspace));
};
