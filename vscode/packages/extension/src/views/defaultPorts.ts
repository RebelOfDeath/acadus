import type { AcadusWorkspace } from '@acadus/core';
import type { ViewPorts } from './ports';
import { hasActiveRuns, listRunEntries } from './runs/FileRunsSource';

const NOT_YET = 'is not available in this build yet.';

/** Name of a venue template until C7's `PaperTemplate` is wired: the id with a capital letter. */
function templateName(id: string): string {
  if (id === 'plain') return 'Plain (no venue template)';
  return id.length > 0 ? id.toUpperCase() : 'Plain (no venue template)';
}

/**
 * The ports for a workspace when no core adapter is wired. The run records are read from the files; everything
 * that needs a core area that has not landed answers "not available", which the views show as a plain state.
 */
export function defaultPorts(workspace: AcadusWorkspace): ViewPorts {
  return {
    facts: {
      pdfCurrent: () => Promise.resolve(undefined),
      knowledgeBase: () => Promise.resolve(undefined),
      templateName,
    },
    runs: {
      list: (limit) => listRunEntries(workspace, limit),
      find: async (runId) =>
        (await listRunEntries(workspace, Number.MAX_SAFE_INTEGER)).find(
          (entry) => entry.runId === runId,
        ),
      hasActive: () => hasActiveRuns(workspace),
      cancel: () => Promise.resolve({ ok: false, message: `Cancelling a run ${NOT_YET}` }),
      refresh: () => Promise.resolve({ ok: false, message: `Refreshing a run ${NOT_YET}` }),
      export: () => Promise.resolve({ ok: false, message: `Exporting a run ${NOT_YET}` }),
    },
    experiments: {
      runnerIsExp: () => workspace.platform.settings.get('acadus.runner.kind') === 'acadus-exp',
      list: () => Promise.resolve({ entries: [], error: `Experiments ${NOT_YET}` }),
      status: () => Promise.resolve({ error: `Experiments ${NOT_YET}` }),
      compare: () => Promise.resolve({ error: `Experiments ${NOT_YET}` }),
      inFlight: () => Promise.resolve(false),
      filePath: () => Promise.resolve(undefined),
      dryRun: () => Promise.resolve({ error: `Running an experiment ${NOT_YET}` }),
      run: () => Promise.resolve({ ok: false, message: `Running an experiment ${NOT_YET}` }),
      cancel: () => Promise.resolve({ ok: false, message: `Cancelling an experiment ${NOT_YET}` }),
      aggregate: () =>
        Promise.resolve({ ok: false, message: `Aggregating an experiment ${NOT_YET}` }),
      promote: () => Promise.resolve({ error: `Promoting a value ${NOT_YET}` }),
      recordResult: () => Promise.resolve({ ok: false, message: `Recording a result ${NOT_YET}` }),
    },
    zotero: {
      testConnection: () =>
        Promise.resolve({ connected: false, detail: `The Zotero library ${NOT_YET}` }),
      libraries: () => Promise.resolve([]),
      collections: () => Promise.resolve([]),
      collectionItems: () => Promise.resolve({ items: [], error: `The Zotero library ${NOT_YET}` }),
      search: () => Promise.resolve({ items: [], error: `The Zotero library ${NOT_YET}` }),
      itemLink: (library, key) =>
        `zotero://select/${library.isGroup ? `groups/${library.id}` : 'library'}/items/${key}`,
    },
    bibliography: {
      tracked: () => Promise.resolve([]),
      conflicts: () => Promise.resolve([]),
      bibName: () => Promise.resolve(undefined),
      isBibliographyDeclared: () => Promise.resolve(true),
      add: (items) =>
        Promise.resolve(
          items.map(() => ({
            success: false,
            message: `Adding a reference ${NOT_YET}`,
            needsConflictResolution: false,
          })),
        ),
      remove: () =>
        Promise.resolve({
          success: false,
          message: `Removing a reference ${NOT_YET}`,
          needsConflictResolution: false,
        }),
    },
    targets: {
      list: () =>
        Promise.resolve({ targets: [], default: null, problems: [], error: `Targets ${NOT_YET}` }),
      check: (target) =>
        Promise.resolve({
          target: target ?? '',
          checks: [],
          failed: 0,
          warnings: 0,
          error: `Checking a target ${NOT_YET}`,
        }),
    },
  };
}
