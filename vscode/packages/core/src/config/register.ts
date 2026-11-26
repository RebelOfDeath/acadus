import type { ServiceRegistration } from '../contracts';
import { AcadusConfigImpl, AcadusConfigKey } from './AcadusConfig';

/** Registers the layered HOCON configuration. */
export const registerConfigServices: ServiceRegistration = (registry) => {
  registry.register(AcadusConfigKey, (workspace) => new AcadusConfigImpl(workspace));
};
