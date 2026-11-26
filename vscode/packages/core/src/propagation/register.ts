import { PropagationServiceKey, type ServiceRegistration } from '../contracts';
import { PropagationServiceImpl } from './PropagationServiceImpl';

/** Registers the `PropagationService` port. */
export const registerPropagationServices: ServiceRegistration = (registry) => {
  registry.register(PropagationServiceKey, (workspace) => new PropagationServiceImpl(workspace));
};
