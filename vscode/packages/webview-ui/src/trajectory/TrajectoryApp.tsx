import { useEffect, useMemo, useState } from 'preact/hooks';
import { Checkbox } from '../kit/components/Checkbox';
import { EmptyState } from '../kit/components/EmptyState';
import { announce } from '../kit/components/LiveRegion';
import { Icon } from '../kit/components/Icon';
import { IconButton } from '../kit/components/IconButton';
import { Select } from '../kit/components/Select';
import { Table, type Column } from '../kit/components/Table';
import { Toolbar, ToolbarSeparator, ToolbarSpacer } from '../kit/components/Toolbar';
import { useClient, useCommand, useHostEvent, usePersistedState } from '../kit/host';
import type { SortState } from '../kit/sort';
import {
  formatWhen,
  headingText,
  KIND_ICONS,
  KIND_LABELS,
  kindCounts,
  sidesText,
  versionsOf,
  visibleEvents,
  whatText,
} from './model';
import type { TrajectoryKind, TrajectoryProtocol, TrajectoryRowData } from './protocol';

const ALL_VERSIONS = 'all';

const COLUMNS: Column<TrajectoryRowData>[] = [
  {
    id: 'when',
    header: 'When',
    flex: 2,
    minWidth: 112,
    render: (row) => <span class="acadus-muted">{formatWhen(row.at, row.atText)}</span>,
    sortValue: (row) => row.at,
  },
  {
    id: 'kind',
    header: 'Kind',
    flex: 2,
    minWidth: 104,
    render: (row) => (
      <span class="trajectory-kind">
        <Icon name={KIND_ICONS[row.kind]} />
        <span>{KIND_LABELS[row.kind]}</span>
      </span>
    ),
    sortValue: (row) => KIND_LABELS[row.kind],
  },
  {
    id: 'version',
    header: 'Version',
    flex: 1,
    minWidth: 60,
    minTableWidth: 420,
    render: (row) => (
      <span class="acadus-muted">{row.version === null ? '' : `v${row.version}`}</span>
    ),
    sortValue: (row) => row.version,
  },
  {
    id: 'seen',
    header: 'Seen in',
    flex: 2,
    minWidth: 100,
    minTableWidth: 520,
    render: (row) => <span class="acadus-muted">{sidesText(row.sides)}</span>,
    sortValue: (row) => sidesText(row.sides),
  },
  {
    id: 'what',
    header: 'What',
    flex: 8,
    minWidth: 180,
    render: (row) => (
      <span class="trajectory-what">
        {row.targets.length > 1 ? (
          <span class="acadus-count" title={row.targets.join('\n')}>
            {row.targets.length}
          </span>
        ) : null}
        <span class="trajectory-what__title">{row.title}</span>
        {row.detail.trim() !== '' ? (
          <span class="trajectory-what__detail acadus-muted">{row.detail}</span>
        ) : null}
      </span>
    ),
    sortValue: (row) => row.title,
  },
];

function describe(row: TrajectoryRowData): string {
  return [
    KIND_LABELS[row.kind],
    formatWhen(row.at, row.atText),
    row.version === null ? '' : `version ${row.version}`,
    sidesText(row.sides),
    whatText(row),
  ]
    .filter((part) => part !== '')
    .join(', ');
}

export function TrajectoryApp() {
  const state = useHostEvent<TrajectoryProtocol, 'state'>('state');
  const client = useClient<TrajectoryProtocol>();
  const command = useCommand();
  // The kit subscribes to the host's events after the first paint, and the host may answer the first `ready` before
  // that. Saying it again once the subscription exists makes the host send the state a second time.
  useEffect(() => client.notify('ready'), [client]);
  const [hiddenKinds, setHiddenKinds] = usePersistedState<TrajectoryKind[]>(
    'trajectory:hidden',
    [],
  );
  const [versionChoice, setVersionChoice] = usePersistedState<string>(
    'trajectory:version',
    ALL_VERSIONS,
  );
  const [sort, setSort] = usePersistedState<SortState | null>('trajectory:sort', null);
  const [selection, setSelection] = useState<readonly string[]>([]);
  const [reloading, setReloading] = useState(false);
  const [, setRestore] = usePersistedState<{ root: string; ideaId: string } | null>(
    'restore',
    null,
  );
  const workspace = state?.workspace;
  const ideaOfState = state?.ideaId;
  useEffect(() => {
    if (workspace !== undefined && ideaOfState !== undefined)
      setRestore({ root: workspace, ideaId: ideaOfState });
  }, [workspace, ideaOfState]);

  const events = state?.events;
  const counts = useMemo(() => kindCounts(events ?? []), [events]);
  const versions = useMemo(() => versionsOf(events ?? []), [events]);
  const hidden = useMemo(() => new Set(hiddenKinds), [hiddenKinds]);
  const chosenVersion = Number.parseInt(versionChoice, 10);
  const version = Number.isInteger(chosenVersion) && chosenVersion > 0 ? chosenVersion : undefined;
  const rows = useMemo(
    () => visibleEvents(events ?? [], hidden, version),
    [events, hidden, version],
  );
  if (!state) return null;

  const open = (row: TrajectoryRowData) => {
    if (row.targets.length === 0) return;
    client.request('openTarget', { event: row.index }).catch((error: unknown) => {
      announce(error instanceof Error ? error.message : String(error));
    });
  };
  const reload = () => {
    setReloading(true);
    client
      .request('reload')
      .catch((error: unknown) => {
        announce(error instanceof Error ? error.message : String(error));
      })
      .finally(() => setReloading(false));
  };
  const toggle = (kind: TrajectoryKind, shown: boolean) =>
    setHiddenKinds(shown ? hiddenKinds.filter((k) => k !== kind) : [...hiddenKinds, kind]);

  return (
    <>
      <header class="trajectory-header">
        <h1 class="trajectory-header__title">{headingText(state)}</h1>
        {state.notes.length > 0 ? (
          <div class="trajectory-notes acadus-muted" role="note">
            {state.notes.map((note) => (
              <p key={note}>{note}</p>
            ))}
          </div>
        ) : null}
      </header>
      <Toolbar label="Trajectory filters" class="trajectory-filters">
        {counts.map(({ kind, count }) => (
          <span class="trajectory-filter" key={kind}>
            <Checkbox
              label={`${KIND_LABELS[kind]} (${count})`}
              checked={!hidden.has(kind)}
              onChange={(shown) => toggle(kind, shown)}
            />
          </span>
        ))}
        <ToolbarSpacer />
        {versions.length > 1 ? (
          <>
            <span class="acadus-muted">Version</span>
            <Select
              label="Version"
              value={versionChoice}
              options={[
                { value: ALL_VERSIONS, label: 'All versions' },
                ...versions.map((v) => ({ value: String(v), label: `v${v}` })),
              ]}
              onChange={setVersionChoice}
            />
            <ToolbarSeparator />
          </>
        ) : null}
        <IconButton
          icon="refresh"
          label="Read the trajectory again"
          onClick={reload}
          disabled={reloading}
        >
          Reload
        </IconButton>
        <IconButton
          icon="question"
          label="Help on the idea trajectory"
          onClick={() => command('acadus.openDocs', 'ideation')}
        >
          Help
        </IconButton>
      </Toolbar>
      <Table
        label="Trajectory"
        columns={COLUMNS}
        rows={rows}
        rowKey={(row) => String(row.index)}
        selection={selection}
        onSelectionChange={setSelection}
        onActivate={open}
        sort={sort ?? undefined}
        onSortChange={(next) => setSort(next ?? null)}
        rowTitle={(row) => `${row.title}\n${row.detail}`.trim()}
        rowLabel={describe}
        rowContext={(row) =>
          row.targets.length === 0
            ? undefined
            : {
                webviewSection: 'trajectoryEvent',
                ideaId: state.ideaId,
                eventIndex: row.index,
                targetCount: row.targets.length,
              }
        }
        empty={
          <EmptyState title="No events match the filters" icon="filter">
            Switch a kind back on, or choose all versions.
          </EmptyState>
        }
      />
    </>
  );
}
