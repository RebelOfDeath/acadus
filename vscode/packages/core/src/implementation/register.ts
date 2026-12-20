import type { ServiceRegistration } from '../contracts/workspace';
import { FeedbackService, FeedbackServiceKey } from './feedback';
import { GitWork } from './gitWork';
import { ImplementationServiceImpl, ImplementationServiceKey } from './implementationService';
import { ImplementationOps, ImplementationOpsKey } from './ops';
import { PlanServiceImpl, PlanServiceKey } from './planService';
import { ImplementationKbKey } from './seams';

/**
 * Registers the services of the implementation area: plans, the implement flow, feedback, and the operations
 * behind the seven `acadus_*` plan and implementation tools.
 *
 * The manifest reader (`ManifestReaderKey`) comes from `registerManifestServices` (workstream C2); compose both.
 * The knowledge base (`ImplementationKbKey`) and the smoke run's backends (`SmokeBackendsKey`)
 * belong to other workstreams: whoever composes the workspace registers them. Without `ImplementationKbKey`,
 * the services that read an idea or file a proposal fail with the workspace's "no registration" error.
 */
export const registerImplementationServices: ServiceRegistration = (registry) => {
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
