import type { ServiceRegistration } from '../contracts/workspace';
import { StalenessDetectorKey } from '../contracts/services';
import { StalenessDetectorImpl } from './StalenessDetectorImpl';

/** Registers the staleness detector (workstream C2). */
export const registerStalenessServices: ServiceRegistration = (registry) => {
  registry.register(StalenessDetectorKey, (workspace) => new StalenessDetectorImpl(workspace));
};
