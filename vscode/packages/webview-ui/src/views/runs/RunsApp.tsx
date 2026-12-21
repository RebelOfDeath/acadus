import { useState } from 'preact/hooks';
import { Banner } from '../../kit/components/Banner';
import { EmptyState } from '../../kit/components/EmptyState';
import { Icon, type IconTone } from '../../kit/components/Icon';
import { Table, type Column } from '../../kit/components/Table';
import { announce } from '../../kit/components/LiveRegion';
import { useClient, useHostEvent, usePersistedState } from '../../kit/host';
import type { SortState } from '../../kit/sort';
import type { RunDisplayState, RunRow, RunsProtocol } from './protocol';

const STATE_ICON: Record<RunDisplayState, { icon: string; tone: IconTone; spin?: boolean }> = {
  queued: { icon: 'clock', tone: 'queued' },
  running: { icon: 'sync', tone: 'running', spin: true },
  finished: { icon: 'pass', tone: 'passed' },
  failed: { icon: 'error', tone: 'failed' },
  'timed-out': { icon: 'watch', tone: 'failed' },
  cancelled: { icon: 'circle-slash', tone: 'skipped' },
  lost: { icon: 'question', tone: 'skipped' },
};

const COLUMNS: Column<RunRow>[] = [
  {
    id: 'producer',
    header: 'Producer',
    flex: 1,
    minWidth: 80,
    render: (run) => (
      <span class="runs-producer">
        <Icon name="file-code" />
        <span class="runs-producer__name">{run.producer}</span>
      </span>
    ),
    sortValue: (run) => run.producer,
  },
  {
    id: 'started',
    header: 'Started',
    flex: 2,
    minWidth: 100,
    render: (run) => run.started,
    sortValue: (run) => run.startedSort,
  },
  {
    id: 'state',
    header: 'State',
    flex: 2,
    minWidth: 112,
    render: (run) => {
      const look = STATE_ICON[run.state];
      return (
        <span class="runs-state">
          <Icon name={look.icon} tone={look.tone} spin={look.spin} />
          <span>{run.stateText}</span>
        </span>
      );
    },
    sortValue: (run) => run.stateText,
  },
  {
    id: 'runner',
    header: 'Runner',
    flex: 1,
    minWidth: 80,
    minTableWidth: 520,
    render: (run) => <span class="acadus-muted">{run.runner}</span>,
    sortValue: (run) => run.runner,
  },
  {
    id: 'target',
    header: 'Target',
    flex: 1,
    minWidth: 72,
    minTableWidth: 600,
    render: (run) => <span class="acadus-muted">{run.target}</span>,
    sortValue: (run) => run.target,
  },
  {
    id: 'detail',
    header: 'Detail',
    flex: 2,
    minWidth: 110,
    minTableWidth: 720,
    render: (run) => <span class="acadus-muted">{run.detail}</span>,
    sortValue: (run) => run.detail,
  },
  {
    id: 'duration',
    header: 'Duration',
    flex: 1,
    minWidth: 72,
    // In a sidebar of ordinary width the first three columns fit without a horizontal scroll bar.
    minTableWidth: 380,
    align: 'end',
    render: (run) => <span class="acadus-muted">{run.duration}</span>,
    sortValue: (run) => run.durationMs,
  },
];

function describe(run: RunRow): string {
  return [
    `${run.producer}, ${run.stateText}`,
    run.started,
    run.runner,
    run.target,
    run.detail,
    run.duration,
  ]
    .filter((part) => part !== '')
    .join(', ');
}

export function RunsApp() {
  const state = useHostEvent<RunsProtocol, 'state'>('state');
  const client = useClient<RunsProtocol>();
  const [selection, setSelection] = useState<readonly string[]>([]);
  const [sort, setSort] = usePersistedState<SortState | null>('runs:sort', null);
  const [hintHidden, setHintHidden] = useState(false);
  if (!state) return null;

  const open = (run: RunRow) => {
    client.request('openLogs', { runId: run.id }).catch((error: unknown) => {
      announce(error instanceof Error ? error.message : String(error));
    });
  };

  return (
    <>
      {state.hint && !hintHidden ? (
        <Banner onDismiss={() => setHintHidden(true)}>{state.hint}</Banner>
      ) : null}
      <Table
        label="Runs"
        columns={COLUMNS}
        rows={state.runs}
        rowKey={(run) => run.id}
        selection={selection}
        onSelectionChange={setSelection}
        onActivate={open}
        sort={sort ?? undefined}
        onSortChange={(next) => setSort(next ?? null)}
        rowTitle={describe}
        rowLabel={describe}
        rowContext={(run) => ({
          webviewSection: 'run',
          runId: run.id,
          runActive: run.active,
          runViaExp: run.viaExp,
          runHasLogs: run.hasLogs,
        })}
        empty={
          <EmptyState title="No runs yet" icon="history">
            Regenerating an artifact runs its producer and records the run here.
          </EmptyState>
        }
      />
      {state.truncated ? <p class="acadus-muted runs-note">Showing the 200 newest runs.</p> : null}
    </>
  );
}
