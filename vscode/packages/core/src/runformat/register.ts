import { FingerprintServiceKey } from '../contracts/services';
import type { ServiceRegistration } from '../contracts/workspace';
import { FingerprintDetailsKey, FingerprintServiceImpl } from './FingerprintService';
import { RunFingerprinterImpl, RunFingerprinterKey } from './RunFingerprinter';

/**
 * Registers the fingerprint service (under the port's key and under {@link FingerprintDetailsKey}, the same
 * instance) and the run fingerprinter. An `InterpreterLocator` registered by the extension replaces the default one.
 */
export const registerRunFormatServices: ServiceRegistration = (registry) => {
  registry.register(FingerprintDetailsKey, (workspace) => new FingerprintServiceImpl(workspace));
  registry.register(FingerprintServiceKey, (workspace) => workspace.get(FingerprintDetailsKey));
  registry.register(RunFingerprinterKey, (workspace) => new RunFingerprinterImpl(workspace));
};
