import type { ServiceRegistration } from '../contracts/workspace';
import { ManifestWriteServiceKey } from '../contracts/services';
import { ManifestReaderKey } from '../implementation/seams';
import { ManifestReaderImpl } from './ManifestReaderImpl';
import { ManifestWriteServiceImpl } from './ManifestWriteServiceImpl';

/**
 * Registers the manifest writer and the manifest reader of the implementation flow (workstream C2). The reader
 * is registered under the same key as the stand-in of `registerImplementationServices`, and the registry refuses
 * a second registration of a key: a workspace composes one of the two.
 */
export const registerManifestServices: ServiceRegistration = (registry) => {
  registry.register(
    ManifestWriteServiceKey,
    (workspace) => new ManifestWriteServiceImpl(workspace),
  );
  registry.register(ManifestReaderKey, () => new ManifestReaderImpl());
};
