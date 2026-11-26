import type { ServiceRegistration } from '../contracts/workspace';
import { ManifestWriteServiceKey } from '../contracts/services';
import { ManifestWriteServiceImpl } from './ManifestWriteServiceImpl';

/** Registers the manifest writer (workstream C2). */
export const registerManifestServices: ServiceRegistration = (registry) => {
  registry.register(
    ManifestWriteServiceKey,
    (workspace) => new ManifestWriteServiceImpl(workspace),
  );
};
