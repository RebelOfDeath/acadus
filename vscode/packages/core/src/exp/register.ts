import type { ServiceRegistration } from '../contracts/workspace';
import { AcadusExpCli, AcadusExpKey } from './AcadusExpCli';
import { TargetCatalogImpl, TargetCatalogKey } from './TargetCatalog';

/** Registers the acadus-exp CLI wrapper and the target catalog. */
export const registerExpServices: ServiceRegistration = (registry) => {
  registry.register(AcadusExpKey, (workspace) => new AcadusExpCli(workspace));
  registry.register(TargetCatalogKey, (workspace) => new TargetCatalogImpl(workspace));
};
