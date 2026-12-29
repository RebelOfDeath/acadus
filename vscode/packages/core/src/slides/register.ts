import type { ServiceRegistration } from '../contracts';
import { SlideCompileService, SlideCompileServiceKey } from './SlideCompileService';
import { SlideExportService, SlideExportServiceKey } from './SlideExportService';
import { SlideTemplateService, SlideTemplateServiceKey } from './SlideTemplateService';

/** Registers the host services of the slide editor. They need the LaTeX and the TikZ services. */
export const registerSlidesServices: ServiceRegistration = (registry) => {
  registry.register(SlideCompileServiceKey, (workspace) => new SlideCompileService(workspace));
  registry.register(SlideTemplateServiceKey, (workspace) => new SlideTemplateService(workspace));
  registry.register(SlideExportServiceKey, (workspace) => new SlideExportService(workspace));
};
