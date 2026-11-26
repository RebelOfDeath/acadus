import type { ServiceRegistration } from '../contracts';
import { TemplateMigrationService, TemplateMigrationServiceKey } from './TemplateMigrationService';

export const registerMigrationServices: ServiceRegistration = (registry) => {
  registry.register(TemplateMigrationServiceKey, (ws) => new TemplateMigrationService(ws));
};
