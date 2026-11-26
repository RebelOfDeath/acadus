import {
  ExperimentPromotionError,
  ExperimentPromotionKey,
  ExperimentServiceKey,
  KnowledgeBaseServiceKey,
  RunExportServiceKey,
  RunMonitorKey,
  RunRecordStoreKey,
  TargetCatalogKey,
  type ServiceKey,
} from '@acadus/core';
import { createTestWorkspace } from '@acadus/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { corePorts } from '../../../src/views/corePorts';

function workspaceWith(
  services: [ServiceKey<never>, unknown][],
  files: Record<string, string> = {},
) {
  return createTestWorkspace({
    files,
    registrations: [
      (registry) => {
        for (const [key, service] of services) registry.register(key, () => service);
      },
    ],
  }).workspace;
}

describe('corePorts', () => {
  it('leaves a port out when its service is not registered, so the default stays', () => {
    const ports = corePorts(workspaceWith([]));
    expect(ports.runs).toBeUndefined();
    expect(ports.experiments).toBeUndefined();
    expect(ports.targets).toBeUndefined();
    expect(ports.zotero).toBeUndefined();
    expect(ports.bibliography).toBeUndefined();
    expect(ports.facts).toBeDefined();
  });

  it('names venue templates from core and knows no knowledge base yet', async () => {
    const facts = corePorts(workspaceWith([])).facts!;
    expect(facts.templateName('plain')).toBe('Plain (no venue template)');
    expect(facts.templateName('acm')).toBe('ACM (acmart, sigconf)');
    expect(await facts.knowledgeBase()).toBeUndefined();
    expect(await facts.pdfCurrent()).toBeUndefined();
  });

  it('reads the knowledge base status from the knowledge base service', async () => {
    const status = { present: true, name: 'lit', papers: 12, openProposals: 2 };
    const facts = corePorts(
      workspaceWith([
        [KnowledgeBaseServiceKey as never, { status: () => Promise.resolve(status) }],
      ]),
    ).facts!;
    expect(await facts.knowledgeBase()).toEqual({
      present: true,
      name: 'lit',
      papers: 12,
      openProposals: 2,
    });
    const unnamed = corePorts(
      workspaceWith([
        [
          KnowledgeBaseServiceKey as never,
          { status: () => Promise.resolve({ ...status, present: false, name: undefined }) },
        ],
      ]),
    ).facts!;
    expect(await unnamed.knowledgeBase()).toEqual({ present: false, papers: 12, openProposals: 2 });
  });

  describe('runs', () => {
    const record = {
      run_id: 'a',
      producer_id: 'p',
      runner: 'built-in',
      state: 'running',
      timestamp: 'x',
      stderr_file: 'a.err',
    };
    const records = {
      list: vi.fn(() => Promise.resolve([{ fileId: 'a', record }])),
      find: vi.fn((id: string) =>
        Promise.resolve(id === 'a' ? { fileId: 'a', record } : undefined),
      ),
    };

    it('lists and finds records through the store and sees an active run', async () => {
      const runs = corePorts(workspaceWith([[RunRecordStoreKey as never, records]])).runs!;
      expect((await runs.list(10))[0]).toMatchObject({
        runId: 'a',
        producerId: 'p',
        state: 'running',
        stderrFile: 'a.err',
      });
      expect(records.list).toHaveBeenCalledWith({ limit: 10 });
      expect(await runs.find('a')).toMatchObject({ runId: 'a' });
      expect(await runs.find('nope')).toBeUndefined();
      expect(await runs.hasActive()).toBe(true);
    });

    it('exports through the export service and turns its refusal into a message', async () => {
      const exporter = {
        export: vi.fn((id: string) =>
          id === 'a'
            ? Promise.resolve({ relativePath: '.acadus/exports/a.json' })
            : Promise.reject(new Error('The run has not finished.')),
        ),
      };
      const runs = corePorts(
        workspaceWith([
          [RunRecordStoreKey as never, records],
          [RunExportServiceKey as never, exporter],
        ]),
      ).runs!;
      expect(await runs.export('a')).toEqual({ ok: true, path: '.acadus/exports/a.json' });
      expect(await runs.export('b')).toEqual({ ok: false, message: 'The run has not finished.' });
    });

    it('cancels and refreshes through the run monitor, and says so when acadus-exp does not answer', async () => {
      const monitor = {
        cancel: vi.fn((id: string) => Promise.resolve(id === 'a' ? {} : undefined)),
        refresh: vi.fn(() => Promise.resolve(undefined)),
      };
      const runs = corePorts(
        workspaceWith([
          [RunRecordStoreKey as never, records],
          [RunMonitorKey as never, monitor],
        ]),
      ).runs!;
      expect(await runs.cancel('a')).toEqual({ ok: true });
      expect(await runs.cancel('b')).toMatchObject({ ok: false });
      expect(await runs.refresh('a')).toMatchObject({
        ok: false,
        message: expect.stringContaining('did not answer') as string,
      });
    });

    it('says plainly that cancelling needs the monitor when there is none', async () => {
      const runs = corePorts(workspaceWith([[RunRecordStoreKey as never, records]])).runs!;
      expect(await runs.cancel('a')).toMatchObject({
        ok: false,
        message: expect.stringContaining('not available') as string,
      });
    });
  });

  describe('experiments', () => {
    const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value });
    const fail = (error: string) => Promise.resolve({ ok: false as const, error, code: null });
    const service = {
      isAcadusExpRunner: () => true,
      list: vi.fn(() => ok([{ id: 'a' }])),
      status: vi.fn((id: string) =>
        id === 'a' ? ok({ state: 'running' }) : fail('no such experiment'),
      ),
      compare: vi.fn(() => fail('compare failed')),
      experimentsInFlight: vi.fn(() => Promise.resolve(['a'])),
      dryRun: vi.fn(() => ok({ runs: 4 })),
      start: vi.fn((id: string) => (id === 'a' ? ok({}) : fail('did not start'))),
      cancel: vi.fn(() => ok({})),
      aggregate: vi.fn(() =>
        ok({
          runs: 8,
          configurations: 2,
          path: '.acadus/experiments/a/aggregate.json',
          reused: true,
          runId: null,
        }),
      ),
    };
    const port = () =>
      corePorts(
        workspaceWith([[ExperimentServiceKey as never, service]], {
          '/project/.acadus/experiments/a.yaml': 'x',
        }),
      ).experiments!;

    it('maps answers to values and errors', async () => {
      const experiments = port();
      expect(experiments.runnerIsExp()).toBe(true);
      expect(await experiments.list()).toEqual({ entries: [{ id: 'a' }] });
      expect(await experiments.status('a')).toEqual({ status: { state: 'running' } });
      expect(await experiments.status('b')).toEqual({ error: 'no such experiment' });
      expect(await experiments.compare('a')).toEqual({ error: 'compare failed' });
      expect(await experiments.inFlight()).toBe(true);
    });

    it('turns a list failure into an empty list with the error', async () => {
      service.list.mockImplementationOnce(() => fail('acadus-exp is not installed.') as never);
      expect(await port().list()).toEqual({ entries: [], error: 'acadus-exp is not installed.' });
    });

    it('runs with the chosen target, plans first, and reports a start that failed', async () => {
      const experiments = port();
      expect(await experiments.dryRun('a', 'cluster')).toEqual({ plan: { runs: 4 } });
      expect(service.dryRun).toHaveBeenCalledWith('a', 'cluster');
      expect(await experiments.run('a', 'cluster', false)).toEqual({ ok: true });
      expect(service.start).toHaveBeenCalledWith('a', 'cluster', false);
      expect(await experiments.run('b', null, true)).toEqual({
        ok: false,
        message: 'did not start',
      });
    });

    it('maps the aggregate to counts, the file and whether it was unchanged', async () => {
      expect(await port().aggregate('a')).toEqual({
        ok: true,
        runs: 8,
        configurations: 2,
        path: '.acadus/experiments/a/aggregate.json',
        unchanged: true,
      });
    });

    it('finds the experiment file only when it exists', async () => {
      const experiments = port();
      expect(await experiments.filePath('a')).toBe('.acadus/experiments/a.yaml');
      expect(await experiments.filePath('missing')).toBeUndefined();
    });

    it('promotes through the promotion service, passing the editor, and reports its refusal', async () => {
      const promotion = {
        promote: vi.fn((request: { metric: string }, _editor?: unknown) =>
          request.metric === 'bad'
            ? Promise.reject(new ExperimentPromotionError('The metric is not in the aggregate.'))
            : Promise.resolve({
                artifactId: 'a_acc',
                producerId: 'a',
                snippet: '\\acadusvalue{a_acc}',
                inserted: true,
                problems: [],
              }),
        ),
      };
      const ws = workspaceWith([
        [ExperimentServiceKey as never, service],
        [ExperimentPromotionKey as never, promotion],
      ]);
      const experiments = corePorts(ws).experiments!;
      const editor = { insertAtCaret: () => Promise.resolve(true) };
      expect(await experiments.promote({ experimentId: 'a', metric: 'acc' }, editor)).toMatchObject(
        { artifactId: 'a_acc', inserted: true },
      );
      expect(promotion.promote.mock.calls[0]?.[1]).toBe(editor);
      expect(await experiments.promote({ experimentId: 'a', metric: 'bad' })).toEqual({
        error: 'The metric is not in the aggregate.',
      });
    });

    it('says promoting is not available without the promotion service', async () => {
      expect(await port().promote({ experimentId: 'a', metric: 'acc' })).toMatchObject({
        error: expect.stringContaining('not available') as string,
      });
    });
  });

  it('lists and checks targets through the catalog', async () => {
    const catalog = {
      list: vi.fn(() => Promise.resolve({ targets: [], default: null, problems: [] })),
      check: vi.fn((n?: string | null) =>
        Promise.resolve({ target: n ?? '', checks: [], failed: 0, warnings: 0 }),
      ),
    };
    const targets = corePorts(workspaceWith([[TargetCatalogKey as never, catalog]])).targets!;
    expect(await targets.list()).toMatchObject({ targets: [] });
    expect(await targets.check('cluster')).toMatchObject({ target: 'cluster' });
    expect(catalog.check).toHaveBeenCalledWith('cluster');
  });
});
