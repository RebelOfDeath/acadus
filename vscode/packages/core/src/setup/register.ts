import type { ServiceRegistration } from '../contracts';
import { SetupService, SetupServiceKey } from './SetupService';

export const registerSetupServices: ServiceRegistration = (registry) => {
  registry.register(SetupServiceKey, (ws) => new SetupService(ws));
};
