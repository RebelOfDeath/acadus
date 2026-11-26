import type { ServiceRegistration } from '../contracts';
import { OverleafAutoPull, OverleafAutoPullKey } from './OverleafAutoPull';
import { OverleafCredentials, OverleafCredentialsKey } from './OverleafCredentials';
import { OverleafSyncService, OverleafSyncServiceKey } from './OverleafSyncService';

/** Registers the Overleaf services. The extension calls `workspace.get(OverleafAutoPullKey).start()` on activation. */
export const registerOverleafServices: ServiceRegistration = (registry) => {
  registry.register(OverleafCredentialsKey, (ws) => new OverleafCredentials(ws.platform.secrets));
  registry.register(OverleafSyncServiceKey, (ws) => new OverleafSyncService(ws));
  registry.register(OverleafAutoPullKey, (ws) => new OverleafAutoPull(ws));
};
