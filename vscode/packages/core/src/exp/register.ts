import type { ServiceRegistration } from '../contracts/workspace';
import { AcadusExpCli, AcadusExpKey } from './AcadusExpCli';
import { AcadusExpInstallerImpl, AcadusExpInstallerKey } from './AcadusExpInstaller';
import { ExperimentPromotionImpl, ExperimentPromotionKey } from './ExperimentPromotion';
import {
  ExperimentResultRecorderImpl,
  ExperimentResultRecorderKey,
} from './ExperimentResultRecorder';
import { ExperimentServiceImpl, ExperimentServiceKey } from './ExperimentService';
import { RunMonitorKey, RunMonitorService } from './RunMonitorService';
import { DEFAULT_POLL_POLICY, type PollPolicy, PollPolicyKey } from './RunWatcher';
import { TargetCatalogImpl, TargetCatalogKey } from './TargetCatalog';

export interface ExpRegistrationOptions {
  /** How often runs and experiments are asked for their state. Tests pass a fast policy. */
  pollPolicy?: PollPolicy;
}

/**
 * The acadus-exp services of one workspace: the CLI wrapper, the target catalog, the run monitor, the installer, the
 * experiment service, the result recorder and the poll policy. The recorder reads the knowledge base through
 * `ResultKnowledgeBaseKey`, which the caller registers (workstream C6's service has the shape).
 * Registering twice throws, so pass the options to this function once instead of replacing a key.
 */
export function createExpRegistration(options: ExpRegistrationOptions = {}): ServiceRegistration {
  return (registry) => {
    registry.register(PollPolicyKey, () => options.pollPolicy ?? DEFAULT_POLL_POLICY);
    registry.register(AcadusExpKey, (workspace) => new AcadusExpCli(workspace));
    registry.register(TargetCatalogKey, (workspace) => new TargetCatalogImpl(workspace));
    registry.register(RunMonitorKey, (workspace) => new RunMonitorService(workspace));
    registry.register(AcadusExpInstallerKey, (workspace) => new AcadusExpInstallerImpl(workspace));
    registry.register(ExperimentServiceKey, (workspace) => new ExperimentServiceImpl(workspace));
    registry.register(
      ExperimentPromotionKey,
      (workspace) => new ExperimentPromotionImpl(workspace),
    );
    registry.register(
      ExperimentResultRecorderKey,
      (workspace) => new ExperimentResultRecorderImpl(workspace),
    );
  };
}

/** {@link createExpRegistration} with the default poll policy. */
export const registerExpServices: ServiceRegistration = createExpRegistration();
