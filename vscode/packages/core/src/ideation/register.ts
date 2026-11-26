import type { ServiceRegistration } from '../contracts';
import { IdeationServiceKey } from './IdeationService';
import { IdeationServiceImpl } from './IdeationServiceImpl';

/**
 * Registers the ideation service of workstream C6 (recording a run's result in the knowledge base). It needs
 * a `RunExportPortKey` registration for the run export of workstream C1.
 */
export const registerIdeationServices: ServiceRegistration = (registry) => {
  registry.register(IdeationServiceKey, (ws) => new IdeationServiceImpl(ws));
};
