import type { ServiceRegistration } from '../contracts';
import { BibSyncService, BibSyncServiceKey } from './BibSyncService';
import { ZoteroAdapter, ZoteroAdapterKey } from './ZoteroAdapter';

/**
 * Registers the references services: Zotero reads and `.bib` sync. The LaTeX engine can
 * register a `ManuscriptLatex` under `ManuscriptLatexKey` to replace the fallback root document lookup.
 */
export const registerReferencesServices: ServiceRegistration = (registry) => {
  registry.register(ZoteroAdapterKey, (ws) => new ZoteroAdapter(ws));
  registry.register(BibSyncServiceKey, (ws) => new BibSyncService(ws));
};
