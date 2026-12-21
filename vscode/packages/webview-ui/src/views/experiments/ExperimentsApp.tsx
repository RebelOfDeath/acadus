import { useEffect, useRef, useState } from 'preact/hooks';
import { Banner } from '../../kit/components/Banner';
import { EmptyState } from '../../kit/components/EmptyState';
import { Icon, type IconTone } from '../../kit/components/Icon';
import { IconButton } from '../../kit/components/IconButton';
import { LinkButton } from '../../kit/components/LinkButton';
import { ProgressBar } from '../../kit/components/ProgressBar';
import { SplitPane } from '../../kit/components/SplitPane';
import { Table, type Column } from '../../kit/components/Table';
import { TabPanel, Tabs } from '../../kit/components/Tabs';
import { Toolbar, ToolbarSeparator } from '../../kit/components/Toolbar';
import { useClient, useCommand, useHostEvent, usePersistedState } from '../../kit/host';
import type {
  CompareRow,
  ExperimentDetail,
  ExperimentRow,
  ExperimentRunRow,
  ExperimentsProtocol,
} from './protocol';

const STATE_ICON: Record<string, { icon: string; tone: IconTone; spin?: boolean }> = {
  running: { icon: 'sync', tone: 'running', spin: true },
  queued: { icon: 'clock', tone: 'queued' },
  pending: { icon: 'circle-large-outline', tone: 'queued' },
  'not-started': { icon: 'circle-large-outline', tone: 'queued' },
  finished: { icon: 'pass', tone: 'passed' },
  complete: { icon: 'pass', tone: 'passed' },
  failed: { icon: 'error', tone: 'failed' },
  invalid: { icon: 'error', tone: 'failed' },
  cancelled: { icon: 'circle-slash', tone: 'skipped' },
  incomplete: { icon: 'circle-slash', tone: 'skipped' },
  lost: { icon: 'question', tone: 'skipped' },
};

function StateCell(props: { state: string }) {
  const look = STATE_ICON[props.state] ?? { icon: 'question', tone: 'skipped' as IconTone };
  return (
    <span class="exp-state">
      <Icon name={look.icon} tone={look.tone} spin={look.spin} />
      <span>{props.state}</span>
    </span>
  );
}

const LIST_COLUMNS: Column<ExperimentRow>[] = [
  {
    id: 'id',
    header: 'Experiment',
    flex: 2,
    minWidth: 84,
    title: (row) => row.id,
    render: (row) => <strong>{row.id}</strong>,
    sortValue: (row) => row.id,
  },
  {
    id: 'state',
    header: 'State',
    flex: 1.5,
    minWidth: 96,
    render: (row) => <StateCell state={row.state} />,
    sortValue: (row) => row.state,
  },
  {
    id: 'progress',
    header: 'Progress',
    flex: 2,
    minWidth: 96,
    render: (row) =>
      row.progress ? (
        <span class="exp-progress" title={row.progressTitle}>
          <ProgressBar
            total={row.progress.planned}
            passed={row.progress.finished}
            failed={row.progress.failed}
            running={row.progress.active}
            label={row.progressTitle}
          />
          <span class="acadus-muted">{row.progressText}</span>
        </span>
      ) : null,
    sortValue: (row) =>
      row.progress && row.progress.planned > 0 ? row.progress.ended / row.progress.planned : null,
  },
  {
    id: 'producer',
    header: 'Producer',
    flex: 1.5,
    minWidth: 90,
    minTableWidth: 480,
    render: (row) => <span class="acadus-muted">{row.producer}</span>,
    sortValue: (row) => row.producer,
  },
  {
    id: 'idea',
    header: 'Idea tested',
    flex: 1.5,
    minWidth: 100,
    minTableWidth: 560,
    render: (row) => <span class="acadus-muted">{row.idea}</span>,
    sortValue: (row) => row.idea,
  },
  {
    id: 'problems',
    header: 'Problems',
    flex: 2,
    minWidth: 110,
    minTableWidth: 400,
    render: (row) => <span class={row.valid ? 'acadus-muted' : 'exp-problem'}>{row.problems}</span>,
    sortValue: (row) => row.problems,
  },
];

const RUN_COLUMNS: Column<ExperimentRunRow>[] = [
  {
    id: 'index',
    header: '#',
    flex: 0.5,
    minWidth: 36,
    render: (r) => r.index,
    sortValue: (r) => r.index,
  },
  {
    id: 'configuration',
    header: 'Configuration',
    flex: 3,
    minWidth: 120,
    render: (r) => r.configuration,
    sortValue: (r) => r.configuration,
  },
  {
    id: 'seed',
    header: 'Seed',
    flex: 1,
    minWidth: 56,
    render: (r) => (r.seed === null ? '' : r.seed),
    sortValue: (r) => r.seed,
  },
  {
    id: 'state',
    header: 'State',
    flex: 1.5,
    minWidth: 90,
    render: (r) => <StateCell state={r.state} />,
    sortValue: (r) => r.state,
  },
  {
    id: 'run',
    header: 'Run',
    flex: 2,
    minWidth: 110,
    minTableWidth: 420,
    render: (r) => <span class="acadus-muted">{r.runId}</span>,
    sortValue: (r) => r.runId,
  },
  {
    id: 'scheduler',
    header: 'Scheduler',
    flex: 2,
    minWidth: 110,
    minTableWidth: 520,
    render: (r) => <span class="acadus-muted">{r.scheduler}</span>,
    sortValue: (r) => r.scheduler,
  },
  {
    id: 'reused',
    header: 'Reused',
    flex: 1,
    minWidth: 64,
    minTableWidth: 600,
    render: (r) => <span class="acadus-muted">{r.reused}</span>,
    sortValue: (r) => r.reused,
  },
];

const COMPARE_COLUMNS: Column<CompareRow>[] = [
  {
    id: 'configuration',
    header: 'Configuration',
    flex: 3,
    minWidth: 110,
    render: (r) => r.configuration,
    sortValue: (r) => r.configuration,
  },
  {
    id: 'metric',
    header: 'Metric',
    flex: 1.5,
    minWidth: 64,
    render: (r) => r.metric,
    sortValue: (r) => r.metric,
  },
  {
    id: 'mean',
    header: 'Mean ± std',
    flex: 2.5,
    minWidth: 110,
    render: (r) => r.meanStd,
    sortValue: (r) => r.mean,
  },
  {
    id: 'n',
    header: 'n',
    flex: 0.5,
    minWidth: 36,
    align: 'end',
    render: (r) => r.n,
    sortValue: (r) => r.n,
  },
  {
    id: 'min',
    header: 'Min',
    flex: 1,
    minWidth: 64,
    minTableWidth: 440,
    align: 'end',
    render: (r) => r.min,
    sortValue: (r) => r.minValue,
  },
  {
    id: 'max',
    header: 'Max',
    flex: 1,
    minWidth: 64,
    minTableWidth: 500,
    align: 'end',
    render: (r) => r.max,
    sortValue: (r) => r.maxValue,
  },
  {
    id: 'finished',
    header: 'Finished',
    flex: 1,
    minWidth: 64,
    minTableWidth: 580,
    align: 'end',
    render: (r) => r.finished,
    sortValue: (r) => r.finished,
  },
  {
    id: 'problems',
    header: 'Problems',
    flex: 2,
    minWidth: 90,
    minTableWidth: 400,
    render: (r) => <span class="exp-problem">{r.problems}</span>,
    sortValue: (r) => r.problems,
  },
];

type DetailState =
  | { id: string; detail: ExperimentDetail }
  | { id: string; error: string }
  | { id: string; loading: true };

function Detail(props: {
  experiment: ExperimentRow;
  onRunSelect: (runId: string | undefined) => void;
  onCompareSelect: (row: CompareRow | undefined) => void;
  tab: string;
  onTab: (tab: string) => void;
  detail: DetailState | undefined;
}) {
  const { experiment, detail } = props;
  const [runSel, setRunSel] = useState<readonly string[]>([]);
  const [compareSel, setCompareSel] = useState<readonly string[]>([]);
  const loaded =
    detail && 'detail' in detail && detail.id === experiment.id ? detail.detail : undefined;
  const summary =
    detail && 'error' in detail
      ? detail.error
      : detail && 'loading' in detail
        ? 'Loading…'
        : (loaded?.summary ?? '');
  return (
    <div class="exp-detail">
      <p class="exp-summary acadus-muted" role="status">
        {summary}
      </p>
      <Tabs
        id="exp-detail"
        label="Experiment detail"
        selected={props.tab}
        onSelect={props.onTab}
        tabs={[
          { id: 'runs', label: 'Runs', ...(loaded ? { count: loaded.runs.length } : {}) },
          { id: 'comparison', label: 'Comparison' },
        ]}
      />
      <TabPanel tabsId="exp-detail" id="runs" selected={props.tab}>
        <Table
          label="Runs of the experiment"
          cellTitles
          columns={RUN_COLUMNS}
          rows={loaded?.runs ?? []}
          rowKey={(r) => String(r.index)}
          selection={runSel}
          onSelectionChange={(keys) => {
            setRunSel(keys);
            const row = loaded?.runs.find((r) => String(r.index) === keys[0]);
            props.onRunSelect(row && row.runId !== '' ? row.runId : undefined);
          }}
          rowContext={(r) => ({
            webviewSection: 'experimentRun',
            experimentId: experiment.id,
            runId: r.runId,
            hasRunId: r.runId !== '',
          })}
          empty={<span class="acadus-muted">No runs planned</span>}
        />
      </TabPanel>
      <TabPanel tabsId="exp-detail" id="comparison" selected={props.tab}>
        <Table
          label="Comparison of the configurations"
          cellTitles
          columns={COMPARE_COLUMNS}
          rows={loaded?.comparison ?? []}
          rowKey={(r) => r.key}
          selection={compareSel}
          onSelectionChange={(keys) => {
            setCompareSel(keys);
            props.onCompareSelect(loaded?.comparison.find((r) => r.key === keys[0]));
          }}
          rowContext={(r) => ({
            webviewSection: 'experimentCompare',
            experimentId: experiment.id,
            metric: r.metric,
            configId: r.configId,
          })}
          empty={
            <span class="acadus-muted">{loaded?.compareEmpty ?? 'Nothing to compare yet'}</span>
          }
        />
      </TabPanel>
    </div>
  );
}

export function ExperimentsApp() {
  const state = useHostEvent<ExperimentsProtocol, 'state'>('state');
  const client = useClient<ExperimentsProtocol>();
  const command = useCommand();
  const [selected, setSelected] = usePersistedState<string | null>('experiments:selected', null);
  const [tab, setTab] = usePersistedState('experiments:tab', 'runs');
  const [detail, setDetail] = useState<DetailState | undefined>();
  const [runId, setRunId] = useState<string | undefined>();
  const [compareRow, setCompareRow] = useState<CompareRow | undefined>();
  const latest = useRef<string | null>(null);

  // An experiment asked for from outside (a trajectory row) is selected when the state that names it arrives.
  const revealed = state?.kind === 'ready' ? state.reveal : undefined;
  useEffect(() => {
    if (revealed) setSelected(revealed);
  }, [revealed]);

  const experiments = state?.kind === 'ready' ? state.experiments : [];
  // With one experiment it is selected for you; a selection whose experiment went away clears the detail.
  const current =
    experiments.find((e) => e.id === selected) ??
    (experiments.length === 1 ? experiments[0] : undefined);
  const currentId = current?.id ?? null;
  // The data of the list changes the detail too (a run ended), so reload when the list does.
  const fingerprint = current
    ? `${current.id}|${current.state}|${current.progressText}|${current.problems}`
    : '';

  useEffect(() => {
    latest.current = currentId;
    setRunId(undefined);
    setCompareRow(undefined);
    if (!currentId || !current || !current.valid) {
      setDetail(undefined);
      if (currentId && current && !current.valid) {
        client
          .request('loadDetail', { id: currentId })
          .then(
            (result) =>
              latest.current === currentId && setDetail({ id: currentId, detail: result }),
          )
          .catch(() => undefined);
      }
      return;
    }
    setDetail((previous) =>
      previous && 'detail' in previous && previous.id === currentId
        ? previous
        : { id: currentId, loading: true },
    );
    client
      .request('loadDetail', { id: currentId })
      .then((result) => {
        // A stale answer for a row that is no longer selected is dropped.
        if (latest.current === currentId) setDetail({ id: currentId, detail: result });
      })
      .catch((error: unknown) => {
        if (latest.current === currentId) {
          setDetail({
            id: currentId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      });
  }, [fingerprint, client]);

  const [listSel, setListSel] = useState<readonly string[]>([]);
  useEffect(() => {
    if (currentId) setListSel([currentId]);
  }, [currentId]);

  if (!state) return null;
  if (state.kind === 'needsExp') {
    return (
      <EmptyState title="Experiments need the acadus-exp runner" icon="beaker">
        This project uses the built-in runner.
        <br />
        <LinkButton onClick={() => command('workbench.action.openSettings', 'acadus.runner.kind')}>
          Open the runner setting
        </LinkButton>
      </EmptyState>
    );
  }

  if (state.kind === 'expMissing') {
    return (
      <EmptyState title="acadus-exp is not installed" icon="beaker">
        The runner of this project is acadus-exp, and Acadus did not find it.
        <br />
        <LinkButton onClick={() => command('acadus.installAcadusExp')}>
          Install acadus-exp
        </LinkButton>{' '}
        <LinkButton onClick={() => command('acadus.useBuiltInRunner')}>
          Use the built-in runner
        </LinkButton>
      </EmptyState>
    );
  }

  const id = current?.id;
  const act = (name: string) => () => id && command(`acadus.experiments.${name}`, id);
  const canPromote = Boolean(id) && (tab === 'comparison' ? Boolean(compareRow) : Boolean(runId));
  const promote = () => {
    if (!id) return;
    if (tab === 'comparison' && compareRow) {
      command('acadus.experiments.promote', {
        experimentId: id,
        metric: compareRow.metric,
        configId: compareRow.configId,
      });
    } else if (runId) {
      command('acadus.experiments.promote', { experimentId: id, runId });
    }
  };

  return (
    <>
      <Toolbar label="Experiment actions">
        <IconButton
          icon="play"
          label="Run"
          title="Start the selected experiment"
          disabled={!id || !current?.valid}
          onClick={act('run')}
        />
        <IconButton
          icon="debug-stop"
          label="Cancel"
          title="Cancel the selected experiment"
          disabled={!current?.canCancel}
          onClick={act('cancel')}
        />
        <IconButton
          icon="symbol-structure"
          label="Aggregate"
          title="Write the aggregate of the finished runs"
          disabled={!id || !current?.valid}
          onClick={act('aggregate')}
        />
        <ToolbarSeparator />
        <IconButton
          icon="go-to-file"
          label="Open Experiment File"
          title="Open the experiment's YAML file"
          disabled={!id}
          onClick={act('openFile')}
        />
        <IconButton
          icon="output"
          label="Open Logs"
          title="Open the logs of the selected run"
          disabled={!runId}
          onClick={() => runId && command('acadus.experiments.openLogs', runId)}
        />
        <ToolbarSeparator />
        <IconButton
          icon="insert"
          label="Promote to Manuscript"
          title="Insert the selected number into the open .tex file"
          disabled={!canPromote}
          onClick={promote}
        />
        <IconButton
          icon="database"
          label="Record Result"
          title="Record the experiment as one result in the knowledge base"
          disabled={!id || !current?.valid}
          onClick={act('recordResult')}
        />
      </Toolbar>
      {state.error ? <Banner tone="warning">{state.error}</Banner> : null}
      <SplitPane
        id="experiments"
        orientation="vertical"
        initial={0.4}
        minSize={90}
        first={
          <Table
            label="Experiments"
            cellTitles
            columns={LIST_COLUMNS}
            rows={experiments}
            rowKey={(row) => row.id}
            selection={listSel}
            onSelectionChange={(keys) => {
              setListSel(keys);
              setSelected(keys[0] ?? null);
            }}
            rowContext={(row) => ({
              webviewSection: 'experiment',
              experimentId: row.id,
              experimentValid: row.valid,
              experimentCanCancel: row.canCancel,
              experimentHasIdea: row.hasIdea,
              ideaId: row.firstIdea,
            })}
            onActivate={(row) => command('acadus.experiments.openFile', row.id)}
            empty={
              <EmptyState title={state.error ? state.error : 'No experiments'} icon="beaker">
                {state.error
                  ? null
                  : 'An experiment is a file in .acadus/experiments/. See the documentation.'}
              </EmptyState>
            }
          />
        }
        second={
          current ? (
            <Detail
              experiment={current}
              tab={tab}
              onTab={setTab}
              detail={detail}
              onRunSelect={setRunId}
              onCompareSelect={setCompareRow}
            />
          ) : (
            <p class="acadus-muted exp-hint">
              Select an experiment to see its runs and comparison.
            </p>
          )
        }
      />
    </>
  );
}
