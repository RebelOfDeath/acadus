import type { ServiceRegistration } from '../contracts';
import { TikzContextService, TikzContextServiceKey } from './TikzContextService';
import { TikzGraphicsService, TikzGraphicsServiceKey } from './TikzGraphicsService';
import { fetchIcons, IconHttpKey, TikzIconService, TikzIconServiceKey } from './TikzIconService';
import { TikzPreviewService, TikzPreviewServiceKey } from './TikzPreviewService';

/** Registers the host services of the TikZ diagram editor. They need the LaTeX services. */
export const registerTikzServices: ServiceRegistration = (registry) => {
  registry.register(TikzContextServiceKey, (workspace) => new TikzContextService(workspace));
  registry.register(TikzGraphicsServiceKey, (workspace) => new TikzGraphicsService(workspace));
  registry.register(
    TikzIconServiceKey,
    (workspace) => new TikzIconService(workspace, workspace.tryGet(IconHttpKey) ?? fetchIcons),
  );
  registry.register(TikzPreviewServiceKey, (workspace) => new TikzPreviewService(workspace));
};
