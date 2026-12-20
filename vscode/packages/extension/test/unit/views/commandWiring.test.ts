import { describe, expect, it, vi } from 'vitest';
import type { ExperimentEntry } from '@acadus/core';
import { COMMAND_IDS } from '../../../src/contributes/commands';
import { CommandRegistry, handlers } from '../../../src/commands/CommandRegistry';
import { HANDLER_SOURCES } from '../../../src/commands/handlers';
import { registerAll } from '../../../src/views/commands';
import { viewCommandHandlers } from '../../../src/views';
import type { ViewsHost } from '../../../src/views/host';
import type { ExperimentsPort } from '../../../src/views/ports';
import { settle, testProject } from './harness';

/**
 * The views register their handlers through the shell's command registry, as every workstream does. These tests
 * build the real registry with the real handler sources, add the views' handlers the way `activateViews` does, and
 * run each command through it: none may answer "not available in this build yet", and none may clash with a
 * handler another workstream wired.
 */
describe('the commands of the views in the shell registry', () => {
  const ok = { ok: true } as const;
  const entry = {
    id: 'e1',
    valid: true,
    problems: [],
    producer: 'train',
    target: null,
    tests: [],
    state: 'running',
    counts: null,
  } as unknown as ExperimentEntry;
  const calls: string[] = [];
  const record =
    <T>(name: string, value: T) =>
    (...args: unknown[]) => (calls.push(`${name}:${JSON.stringify(args)}`), Promise.resolve(value));
  const experiments: ExperimentsPort = {
    runnerIsExp: () => true,
    list: () => Promise.resolve({ entries: [entry] }),
    status: () => Promise.resolve({ error: 'x' }),
    compare: () => Promise.resolve({ error: 'x' }),
    inFlight: () => Promise.resolve(false),
    filePath: () => Promise.resolve(undefined),
    dryRun: record('dryRun', {
      plan: {
        experimentId: 'e1',
        target: null,
        commit: null,
        configurations: 1,
        runs: 2,
        toRun: 2,
        skipped: 0,
        deferred: 0,
        warnings: [],
      },
    }),
    run: record('run', ok),
    cancel: record('experiments.cancel', ok),
    aggregate: record('aggregate', {
      ok: true as const,
      runs: 1,
      configurations: 1,
      path: 'p',
      unchanged: false,
    }),
    promote: () => Promise.resolve({ error: 'no' }),
  };

  function setup() {
    const project = testProject({
      ports: {
        experiments,
        runs: {
          list: () => Promise.resolve([]),
          find: () => Promise.resolve(undefined),
          hasActive: () => Promise.resolve(false),
          cancel: record('cancelRun', ok),
          refresh: record('refreshRun', ok),
          export: record('exportRun', { ok: true as const, path: '.acadus/exports/r.json' }),
        },
        bibliography: {
          ...testProject().ports.bibliography,
          add: (items) => (
            calls.push(`add:${items.map((i) => i.key).join(',')}`),
            Promise.resolve(
              items.map(() => ({
                success: true,
                message: 'Added.',
                needsConflictResolution: false,
              })),
            )
          ),
          remove: record('remove', {
            success: true,
            message: 'Removed.',
            needsConflictResolution: false,
          }),
        },
      },
    });
    const reported: string[] = [];
    const registry = new CommandRegistry<unknown>(
      () => ({}),
      (id) => id,
      (message) => void reported.push(message),
    );
    for (const source of HANDLER_SOURCES) registry.add(source as never);
    const warnings: string[] = [];
    const host = {
      log: {
        info: () => undefined,
        warn: (m: string) => void warnings.push(m),
        error: () => undefined,
      },
      registerCommand: (id: string, handler: (...args: unknown[]) => unknown) =>
        registry.add(handlers({ [id]: (_ctx, ...args) => handler(...args) })),
    } as unknown as ViewsHost;
    const context = {
      host,
      hub: project.hub,
      reloadZotero: vi.fn(),
      recordResult: (_workspace: unknown, id: string) => (
        calls.push(`recordResult:["${id}"]`),
        Promise.resolve()
      ),
    };
    const table = viewCommandHandlers(context);
    registerAll(host, table);
    project.test.platform.prompts.lenient();
    return { project, registry, reported, warnings, table };
  }

  it('wires every command, with no clash with the handlers of the other workstreams', () => {
    const { registry, warnings, table } = setup();
    expect(warnings).toEqual([]);
    for (const id of Object.keys(table)) expect(registry.isWired(id), id).toBe(true);
  });

  it('handles only commands that package.json declares', () => {
    const { table } = setup();
    for (const id of Object.keys(table)) expect(COMMAND_IDS.has(id), id).toBe(true);
  });

  it('leaves open-run-logs and the Zotero search to the shell and the forms, which handle them', () => {
    const { table } = setup();
    expect(Object.keys(table)).not.toContain('acadus.openRunLogs');
    expect(Object.keys(table)).not.toContain('acadus.searchZoteroLibrary');
  });

  it('handles the commands of the run, experiment, Zotero and navigation menus', () => {
    const { table } = setup();
    expect(Object.keys(table).sort()).toEqual(
      [
        'acadus.cancelRun',
        'acadus.checkTarget',
        'acadus.exportRun',
        'acadus.experiments.aggregate',
        'acadus.experiments.cancel',
        'acadus.experiments.openFile',
        'acadus.experiments.openLogs',
        'acadus.experiments.promote',
        'acadus.experiments.recordResult',
        'acadus.experiments.refresh',
        'acadus.experiments.reveal',
        'acadus.experiments.run',
        'acadus.goToManuscript',
        'acadus.refreshRun',
        'acadus.regenerateOnTarget',
        'acadus.zotero.addAllInCollection',
        'acadus.zotero.addToBibliography',
        'acadus.zotero.openDoi',
        'acadus.zotero.openInZotero',
        'acadus.zotero.refresh',
        'acadus.zotero.removeFromBibliography',
      ].sort(),
    );
  });

  it('runs cancel, refresh and export of a run from a string and from a menu context, never "not available"', async () => {
    const { registry, reported } = setup();
    calls.length = 0;
    await registry.run('acadus.cancelRun', ['r1']);
    await registry.run('acadus.cancelRun', [{ webview: 'acadus.runs', runId: 'r2' }]);
    await registry.run('acadus.refreshRun', ['r3']);
    await registry.run('acadus.exportRun', [{ runId: 'r4' }]);
    expect(calls).toEqual([
      'cancelRun:["r1"]',
      'cancelRun:["r2"]',
      'refreshRun:["r3"]',
      'exportRun:["r4"]',
    ]);
    expect(reported).toEqual([]);
  });

  it('runs the experiment commands for the experiment a menu names', async () => {
    const { registry, reported } = setup();
    calls.length = 0;
    await registry.run('acadus.experiments.cancel', [{ experimentId: 'e1' }]);
    await registry.run('acadus.experiments.aggregate', ['e1']);
    await registry.run('acadus.experiments.recordResult', ['e1']);
    await settle();
    expect(calls).toEqual(['experiments.cancel:["e1"]', 'aggregate:["e1"]', 'recordResult:["e1"]']);
    expect(reported).toEqual([]);
  });

  it('starts an experiment only after the plan is confirmed', async () => {
    const { project, registry } = setup();
    calls.length = 0;
    project.test.platform.prompts.willConfirm(false);
    await registry.run('acadus.experiments.run', ['e1']);
    expect(calls.map((c) => c.split(':')[0])).toEqual(['dryRun']);
    project.test.platform.prompts.willConfirm(true);
    await registry.run('acadus.experiments.run', ['e1']);
    expect(calls.map((c) => c.split(':')[0])).toEqual(['dryRun', 'dryRun', 'run']);
    expect(calls.at(-1)).toBe('run:["e1",null,false]');
  });

  it('adds the missing items of a menu, the items of a list, and removes by cite key', async () => {
    const { registry } = setup();
    calls.length = 0;
    const item = (key: string) => ({
      key,
      itemType: 'book',
      title: key,
      creatorSummary: '',
      date: '',
      doi: '',
      libraryId: '0',
      libraryName: 'My Library',
      libraryIsGroup: false,
    });
    expect(
      await registry.run('acadus.zotero.addToBibliography', [
        { items: [item('A'), item('B')], missing: [item('B')] },
      ]),
    ).toBe('Added.');
    expect(await registry.run('acadus.zotero.addToBibliography', [[item('C'), item('D')]])).toBe(
      '2 references added.',
    );
    expect(
      await registry.run('acadus.zotero.removeFromBibliography', [
        [{ citeKey: 'k1' }, { citeKey: 'k2' }],
      ]),
    ).toBe('2 references removed.');
    expect(calls).toEqual(['add:B', 'add:C,D', 'remove:["k1"]', 'remove:["k2"]']);
  });

  it('answers the target commands with a message when acadus-exp lists no targets, and does not throw', async () => {
    const { registry, project } = setup();
    await registry.run('acadus.checkTarget', [{ producerId: 'train' }]);
    await registry.run('acadus.regenerateOnTarget', [{ producerId: 'train' }]);
    expect(project.test.platform.prompts.callsOf('notify').length).toBeGreaterThanOrEqual(2);
  });

  it('asks with a quick pick when export, open logs or promote run from the palette with nothing selected', async () => {
    const { registry, project } = setup();
    const prompts = project.test.platform.prompts;
    const entry = (runId: string, producerId: string) => ({
      runId,
      producerId,
      script: null,
      timestamp: '2026-11-26T10:00:00Z',
      state: 'finished',
      exitCode: 0,
      timedOut: false,
      runner: 'built-in',
      target: null,
      detail: null,
      durationMs: 1,
      stdoutFile: null,
      stderrFile: null,
    });
    project.ports.runs.list = () => Promise.resolve([entry('r9', 'train')]);
    calls.length = 0;
    prompts.willPick<string>((items) => items[0]?.value);
    await registry.run('acadus.exportRun', []);
    expect(calls).toEqual(['exportRun:["r9"]']);
    const picks = prompts.callsOf('pick');
    expect(picks).toHaveLength(1);
    expect(JSON.stringify(picks[0]?.args)).toContain('train');
    // No runs: a message, and nothing exported.
    project.ports.runs.list = () => Promise.resolve([]);
    calls.length = 0;
    await registry.run('acadus.exportRun', []);
    expect(calls).toEqual([]);
    expect(
      prompts
        .callsOf('notify')
        .map((c) => JSON.stringify(c.args))
        .join(),
    ).toContain('There are no runs yet.');
  });

  it('warns when removing a reference that was edited outside Acadus, keeps it, and offers the conflicts', async () => {
    const { registry, project } = setup();
    const edited = {
      success: false,
      message: "'k1' was edited outside Acadus. Resolve the conflict before removing it.",
      needsConflictResolution: true,
    };
    project.ports.bibliography.remove = () => Promise.resolve(edited);
    const status = await registry.run('acadus.zotero.removeFromBibliography', [
      [{ citeKey: 'k1' }],
    ]);
    expect(status).toBe(edited.message);
    const notice = project.test.platform.prompts
      .callsOf('notify')
      .map((c) => JSON.stringify(c.args))
      .join();
    expect(notice).toContain('"level":"warning"');
    expect(notice).toContain('edited outside Acadus');
    expect(notice).toContain('Resolve Conflicts');
  });

  it('says the outcome of removing one reference, and does not warn when nothing was edited', async () => {
    const { registry, project } = setup();
    const before = project.test.platform.prompts.callsOf('notify').length;
    expect(await registry.run('acadus.zotero.removeFromBibliography', [{ citeKey: 'k1' }])).toBe(
      'Removed.',
    );
    expect(project.test.platform.prompts.callsOf('notify').length).toBe(before);
  });

  it('refreshes the Zotero view and the experiments from their commands', async () => {
    const { registry, project } = setup();
    const seen: unknown[] = [];
    project.workspace.platform.events.on('experimentsChanged', (payload) => seen.push(payload));
    await registry.run('acadus.experiments.refresh', []);
    expect(seen).toEqual([{}]);
    await registry.run('acadus.zotero.refresh', []);
  });
});
