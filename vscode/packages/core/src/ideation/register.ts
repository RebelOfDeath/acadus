import type { ServiceRegistration } from '../contracts';
import { IdeationServiceKey } from './IdeationService';
import { IdeationServiceImpl } from './IdeationServiceImpl';

/**
 * Registers the ideation service of workstream C6 (recording a run's result in the knowledge base). It needs
 * the run export service of workstream C1 (`registerRecordServices`).
 */
export const registerIdeationServices: ServiceRegistration = (registry) => {
  registry.register(IdeationServiceKey, (ws) => new IdeationServiceImpl(ws));
};
