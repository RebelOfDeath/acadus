import type { ServiceRegistration } from '../contracts';
import { ProjectScaffolder, ProjectScaffolderKey } from './ProjectScaffolder';

export const registerScaffoldServices: ServiceRegistration = (registry) => {
  registry.register(ProjectScaffolderKey, (ws) => new ProjectScaffolder(ws));
};
