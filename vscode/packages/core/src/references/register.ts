import type { ServiceRegistration } from '../contracts';
import { ArsAdapter, ArsAdapterKey } from './ArsAdapter';
import { BibSyncService, BibSyncServiceKey } from './BibSyncService';
import { ZoteroAdapter, ZoteroAdapterKey } from './ZoteroAdapter';

/**
 * Registers the references services: Zotero reads, `.bib` sync and the citation check. The LaTeX engine can
 * register a `ManuscriptLatex` under `ManuscriptLatexKey` to replace the fallback root document lookup.
 */
export const registerReferencesServices: ServiceRegistration = (registry) => {
  registry.register(ZoteroAdapterKey, (ws) => new ZoteroAdapter(ws));
  registry.register(BibSyncServiceKey, (ws) => new BibSyncService(ws));
  registry.register(ArsAdapterKey, (ws) => new ArsAdapter(ws));
};
