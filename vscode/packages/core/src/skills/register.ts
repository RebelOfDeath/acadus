import type { ServiceRegistration } from '../contracts';
import { SkillRegistryService, SkillRegistryServiceKey } from './SkillRegistryService';

export const registerSkillServices: ServiceRegistration = (registry) => {
  registry.register(SkillRegistryServiceKey, (ws) => new SkillRegistryService(ws));
};
