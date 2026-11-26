import {
  BibSyncServiceKey,
  ExperimentPromotionError,
  ExperimentPromotionKey,
  ExperimentServiceKey,
  KnowledgeBaseServiceKey,
  NO_OPERATION,
  RunMonitorKey,
  TargetCatalogKey,
  LaTeXPdfSyncServiceKey,
  paperTemplateFromId,
  RunExportServiceKey,
  RunRecordStoreKey,
  ZoteroAdapterKey,
  type AcadusWorkspace,
  type ExperimentService,
} from '@acadus/core';
import type {
  BibliographyPort,
  ExperimentsPort,
  FactsPort,
  RunsPort,
  ViewPorts,
  ZoteroLibraryPort,
} from './ports';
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
  const kb = workspace.tryGet(KnowledgeBaseServiceKey);
  const facts: FactsPort = {
    pdfCurrent: async () => (pdf ? await pdf.isPdfCurrent() : undefined),
    knowledgeBase: async () => {
      if (!kb) return undefined;
      const status = await kb.status();
      return {
        present: status.present,
        ...(status.name !== undefined ? { name: status.name } : {}),
        papers: status.papers,
        openProposals: status.openProposals,
      };
    },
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
      cancel: (runId) => monitorAction(workspace.tryGet(RunMonitorKey), 'cancel', runId),
      refresh: (runId) => monitorAction(workspace.tryGet(RunMonitorKey), 'refresh', runId),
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

  const experiments = workspace.tryGet(ExperimentServiceKey);
  if (experiments) ports.experiments = experimentsPort(workspace, experiments);

  const targets = workspace.tryGet(TargetCatalogKey);
  if (targets) {
    ports.targets = { list: () => targets.list(), check: (name) => targets.check(name) };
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

/** Cancel or refresh a run through acadus-exp. `undefined` from the monitor means acadus-exp did not answer. */
async function monitorAction(
  monitor:
    { cancel(id: string): Promise<unknown>; refresh(id: string): Promise<unknown> } | undefined,
  action: 'cancel' | 'refresh',
  runId: string,
): Promise<{ ok: boolean; message?: string }> {
  if (!monitor) return { ok: false, message: 'acadus-exp is not available in this build yet.' };
  const summary = await monitor[action](runId);
  return summary === undefined
    ? {
        ok: false,
        message: `acadus-exp did not answer. Is it installed and the runner of this project?`,
      }
    : { ok: true };
}

const experimentFile = (id: string) => `.acadus/experiments/${id}.yaml`;

function experimentsPort(workspace: AcadusWorkspace, service: ExperimentService): ExperimentsPort {
  const promotion = workspace.tryGet(ExperimentPromotionKey);
  const outcome = (answer: { ok: true } | { ok: false; error: string }) =>
    answer.ok ? { ok: true as const } : { ok: false as const, message: answer.error };
  return {
    runnerIsExp: () => service.isAcadusExpRunner(),
    list: async () => {
      const answer = await service.list();
      return answer.ok ? { entries: answer.value } : { entries: [], error: answer.error };
    },
    status: async (id) => {
      const answer = await service.status(id);
      return answer.ok ? { status: answer.value } : { error: answer.error };
    },
    compare: async (id) => {
      const answer = await service.compare(id);
      return answer.ok ? { comparison: answer.value } : { error: answer.error };
    },
    inFlight: async () => (await service.experimentsInFlight()).length > 0,
    filePath: async (id) =>
      (await workspace.platform.fs.stat(workspace.resolve(experimentFile(id))))?.type === 'file'
        ? experimentFile(id)
        : undefined,
    dryRun: async (id, target) => {
      const answer = await service.dryRun(id, target);
      return answer.ok ? { plan: answer.value } : { error: answer.error };
    },
    run: async (id, target, rerun) => outcome(await service.start(id, target, rerun)),
    cancel: async (id) => outcome(await service.cancel(id)),
    aggregate: async (id) => {
      const answer = await service.aggregate(id);
      return answer.ok
        ? {
            ok: true,
            runs: answer.value.runs,
            configurations: answer.value.configurations,
            path: answer.value.path ?? '',
            unchanged: answer.value.reused,
          }
        : { ok: false, message: answer.error };
    },
    promote: async (request, editor) => {
      if (!promotion) return { error: 'Promoting a value is not available in this build yet.' };
      try {
        return await promotion.promote(request, editor, NO_OPERATION);
      } catch (error) {
        if (error instanceof ExperimentPromotionError) return { error: error.message };
        throw error;
      }
    },
    // The Record Result form (E5) asks for the outcome and the statement first.
    recordResult: () =>
      Promise.resolve({
        ok: false,
        message: 'Recording a result needs its form, which is not available in this build yet.',
      }),
  };
}
