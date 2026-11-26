import type { ServiceRegistration } from '../contracts/workspace';
import { ManifestWriteServiceKey } from '../contracts/services';
import { ManifestReaderKey } from '../implementation/seams';
import { ManifestReaderImpl } from './ManifestReaderImpl';
import { ManifestWriteServiceImpl } from './ManifestWriteServiceImpl';

/**
 * Registers the manifest writer and the manifest reader of the implementation flow (workstream C2).
 * `registerImplementationServices` does not register a reader, so a workspace composes both.
 */
export const registerManifestServices: ServiceRegistration = (registry) => {
  registry.register(
    ManifestWriteServiceKey,
    (workspace) => new ManifestWriteServiceImpl(workspace),
  );
  registry.register(ManifestReaderKey, () => new ManifestReaderImpl());
};
