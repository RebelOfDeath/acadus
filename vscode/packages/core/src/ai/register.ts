import { AiRewriteServiceKey, type ServiceRegistration } from '../contracts';
import { AiRewriteServiceImpl } from './AiRewriteService';

/** Registers the AI rewrite service. It needs the configuration and the agent services. */
export const registerAiServices: ServiceRegistration = (registry) => {
  registry.register(AiRewriteServiceKey, (workspace) => new AiRewriteServiceImpl(workspace));
};
