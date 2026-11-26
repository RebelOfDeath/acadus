import {
  BibSyncServiceKey,
  LaTeXPdfSyncServiceKey,
  paperTemplateFromId,
  RunExportServiceKey,
  RunRecordStoreKey,
  ZoteroAdapterKey,
  type AcadusWorkspace,
} from '@acadus/core';
import type { BibliographyPort, FactsPort, RunsPort, ViewPorts, ZoteroLibraryPort } from './ports';
import { RUNS_LIMIT, runEntryFromRecord } from './runs/FileRunsSource';

/**
 * Adapters over the core services that exist (parity items in the E4 list): the PDF state of C3, the run
 * records and export of C1, and the Zotero adapter and bibliography sync of C7. A service that is not
 * registered in the workspace leaves its port out, so the default (reading files, or "not available") stays.
 * Experiments, targets, run cancellation and the knowledge base status wait for C5 and C6.
 */
export function corePorts(workspace: AcadusWorkspace): Partial<ViewPorts> {
  const ports: { -readonly [K in keyof ViewPorts]?: ViewPorts[K] } = {};

  const pdf = workspace.tryGet(LaTeXPdfSyncServiceKey);
  const facts: FactsPort = {
    pdfCurrent: async () => (pdf ? await pdf.isPdfCurrent() : undefined),
    knowledgeBase: () => Promise.resolve(undefined),
    templateName: (id) => paperTemplateFromId(id).displayName,
  };
  ports.facts = facts;

  const records = workspace.tryGet(RunRecordStoreKey);
  if (records) {
    const exporter = workspace.tryGet(RunExportServiceKey);
    const runs: RunsPort = {
      list: async (limit) =>
        (await records.list({ limit })).map(({ fileId, record }) =>
          runEntryFromRecord(fileId, record as unknown as Record<string, unknown>),
        ),
      find: async (runId) => {
        const found = await records.find(runId);
        return found
          ? runEntryFromRecord(found.fileId, found.record as unknown as Record<string, unknown>)
          : undefined;
      },
      hasActive: async () =>
        (await records.list({ limit: RUNS_LIMIT })).some(
          ({ record }) => record.state === 'queued' || record.state === 'running',
        ),
      cancel: () =>
        Promise.resolve({
          ok: false,
          message: 'Cancelling a run is not available in this build yet.',
        }),
      refresh: () =>
        Promise.resolve({
          ok: false,
          message: 'Refreshing a run is not available in this build yet.',
        }),
      export: async (runId) => {
        if (!exporter)
          return { ok: false, message: 'Exporting a run is not available in this build yet.' };
        try {
          return { ok: true, path: (await exporter.export(runId)).relativePath };
        } catch (error) {
          return { ok: false, message: error instanceof Error ? error.message : String(error) };
        }
      },
    };
    ports.runs = runs;
  }

  const zotero = workspace.tryGet(ZoteroAdapterKey);
  if (zotero) {
    const library: ZoteroLibraryPort = {
      testConnection: () => zotero.testConnection(),
      libraries: () => zotero.fetchLibraries(),
      collections: (lib) => zotero.fetchCollections(lib),
      collectionItems: (lib, collection) => zotero.fetchCollectionItems(lib, collection.key),
      search: (lib, query) => zotero.searchItems(lib, query),
      itemLink: (lib, key) => zotero.itemLink(lib, key),
    };
    ports.zotero = library;
  }

  const bib = workspace.tryGet(BibSyncServiceKey);
  if (bib) {
    const bibliography: BibliographyPort = {
      tracked: () => bib.trackedReferences(),
      conflicts: () => bib.detectConflicts(),
      bibName: async () => {
        const files = await bib.bibliographyFiles();
        const first = files[0];
        return first === undefined ? undefined : first.split(/[\\/]/).pop();
      },
      isBibliographyDeclared: () => bib.isBibliographyDeclared(),
      add: (items) => bib.addReferences(items),
      remove: (citeKey) => bib.removeReference(citeKey),
    };
    ports.bibliography = bibliography;
  }
  return ports;
}
