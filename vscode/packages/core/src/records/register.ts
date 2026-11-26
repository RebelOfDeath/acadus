import type { ServiceRegistration } from '../contracts/workspace';
import { RunExportServiceImpl, RunExportServiceKey } from './RunExportService';
import { RunRecordStoreImpl, RunRecordStoreKey } from './RunRecordStore';

/** Registers the run record store and the run export service. */
export const registerRecordServices: ServiceRegistration = (registry) => {
  registry.register(RunRecordStoreKey, (workspace) => new RunRecordStoreImpl(workspace));
  registry.register(RunExportServiceKey, (workspace) => new RunExportServiceImpl(workspace));
};
