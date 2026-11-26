import type { ServiceRegistration } from '../contracts';
import { ClaimGroundingService, ClaimGroundingServiceKey } from './ClaimGroundingService';

export const registerGroundingServices: ServiceRegistration = (registry) => {
  registry.register(ClaimGroundingServiceKey, (workspace) => new ClaimGroundingService(workspace));
};
