import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Banner } from '../../kit/components/Banner';
import { EmptyState } from '../../kit/components/EmptyState';
import { Icon, type IconTone } from '../../kit/components/Icon';
import { IconButton } from '../../kit/components/IconButton';
import { LinkButton } from '../../kit/components/LinkButton';
import { announce } from '../../kit/components/LiveRegion';
import { PaneHeader } from '../../kit/components/PaneHeader';
import { Select } from '../../kit/components/Select';
import { SplitPane } from '../../kit/components/SplitPane';
import { Table, type Column } from '../../kit/components/Table';
import { TextField } from '../../kit/components/TextField';
import { Toolbar, ToolbarSeparator } from '../../kit/components/Toolbar';
import { Tree, type TreeNode } from '../../kit/components/Tree';
import { useClient, useCommand, useHostListener, usePersistedState } from '../../kit/host';
import type {
  ZCollection,
  ZItem,
  ZItems,
  ZLibrary,
  ZTracked,
  ZTrackedList,
  ZoteroProtocol,
} from './protocol';

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

function itemIcon(itemType: string): string {
  switch (itemType) {
    case 'book':
    case 'bookSection':
      return 'book';
    case 'webpage':
    case 'blogPost':
      return 'globe';
    case 'computerProgram':
    case 'dataset':
      return 'database';
    default:
      return 'file';
  }
}

/** The second line of an item: creators, year, `doi:`. The item type when all are blank. */
function itemDetail(item: ZItem): string {
  const parts = [
    item.creatorSummary,
    item.date.slice(0, 4),
    item.doi ? `doi:${item.doi}` : '',
  ].filter((p) => p !== '');
  return parts.length > 0 ? parts.join(', ') : item.itemType;
}

const TRACKED_ICON: Record<ZTracked['status'], { icon: string; tone: IconTone; label: string }> = {
  ok: { icon: 'pass', tone: 'passed', label: 'In the bibliography' },
  modified: { icon: 'warning', tone: 'warning', label: 'Edited outside Acadus' },
  deleted: { icon: 'error', tone: 'failed', label: 'Deleted from the .bib file' },
};

const TRACKED_MARK: Record<ZTracked['status'], string> = {
  ok: '',
  modified: 'edited outside Acadus',
  deleted: 'deleted from the .bib file',
};

function libraryNode(library: ZLibrary, collections: readonly ZCollection[] | undefined): TreeNode {
  const children = (parent: string | null): TreeNode[] =>
    (collections ?? [])
      .filter((c) => c.parentKey === parent)
      .map((c) => ({
        id: `c:${library.id}:${c.key}`,
        text: c.name,
        label: c.name,
        icon: 'folder',
        context: { webviewSection: 'zoteroCollection' },
        children: children(c.key),
      }));
  return {
    id: `l:${library.id}`,
    text: library.name,
    label: library.name,
    icon: library.isGroup ? 'organization' : 'library',
    children: children(null),
  };
}

export function ZoteroApp() {
  const client = useClient<ZoteroProtocol>();
  const command = useCommand();
  const searchRef = useRef<HTMLElement | null>(null);

  const [libraries, setLibraries] = useState<readonly ZLibrary[] | undefined>();
  const [connection, setConnection] = useState<
    { connected: boolean; detail: string } | undefined
  >();
  const [collections, setCollections] = useState<Record<string, readonly ZCollection[]>>({});
  const [searchLibrary, setSearchLibrary] = usePersistedState('zotero:library', '0');
  const [node, setNode] = usePersistedState<string | null>('zotero:node', null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [items, setItems] = useState<ZItems | undefined | 'loading'>();
  const [selection, setSelection] = useState<readonly string[]>([]);
  const [tracked, setTracked] = useState<ZTrackedList | undefined>();
  const [trackedSel, setTrackedSel] = useState<readonly string[]>([]);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);

  const trackedKeys = useMemo(
    () => new Set((tracked?.entries ?? []).map((t) => t.zoteroKey)),
    [tracked],
  );

  const loadTracked = useCallback(() => {
    client
      .request('loadTracked')
      .then(setTracked)
      .catch(() => undefined);
  }, [client]);

  const loadAll = useCallback(() => {
    const mine = ++generation.current;
    setLibraries(undefined);
    setConnection(undefined);
    client
      .request('loadLibraries')
      .then((result) => {
        if (mine !== generation.current) return;
        setConnection({ connected: result.connected, detail: result.detail });
        setLibraries(result.libraries);
        setExpanded(new Set(result.libraries.slice(0, 1).map((l) => `l:${l.id}`)));
        for (const library of result.libraries) {
          client
            .request('loadCollections', { library })
            .then(
              (list) =>
                mine === generation.current &&
                setCollections((prev) => ({ ...prev, [library.id]: list })),
            )
            .catch(() => undefined);
        }
      })
      .catch((error: unknown) => {
        if (mine === generation.current) {
          setConnection({
            connected: false,
            detail: error instanceof Error ? error.message : String(error),
          });
          setLibraries([]);
        }
      });
    loadTracked();
  }, [client, loadTracked]);

  useEffect(() => {
    setCollections({});
    loadAll();
  }, [loadAll]);

  useHostListener<ZoteroProtocol, 'reload'>('reload', (payload) => {
    if (payload.scope === 'all') {
      setCollections({});
      loadAll();
    } else loadTracked();
  });
  useHostListener<ZoteroProtocol, 'focus'>('focus', () => searchRef.current?.focus());

  const tree = useMemo(
    () => (libraries ?? []).map((l) => libraryNode(l, collections[l.id])),
    [libraries, collections],
  );
  const selectedCollection = useMemo(() => {
    if (!node?.startsWith('c:')) return undefined;
    const [, libraryId, key] = node.split(':');
    return (collections[libraryId ?? ''] ?? []).find((c) => c.key === key);
  }, [node, collections]);
  const selectedLibraryOfNode = useMemo(
    () =>
      node
        ? (libraries ?? []).find((l) => node === `l:${l.id}` || node.startsWith(`c:${l.id}:`))
        : undefined,
    [node, libraries],
  );

  // Load the items of the selected collection. A stale answer is dropped.
  const itemsRun = useRef(0);
  useEffect(() => {
    if (activeQuery !== '' || !selectedCollection || !selectedLibraryOfNode) {
      if (activeQuery === '') setItems(undefined);
      return;
    }
    const mine = ++itemsRun.current;
    setItems('loading');
    setSelection([]);
    client
      .request('loadItems', { library: selectedLibraryOfNode, collection: selectedCollection })
      .then((result) => mine === itemsRun.current && setItems(result))
      .catch((error: unknown) => {
        if (mine === itemsRun.current) {
          setItems({
            items: [],
            truncated: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      });
  }, [selectedCollection, selectedLibraryOfNode, activeQuery, client]);

  const runSearch = useCallback(
    (text: string, libraryId: string) => {
      const trimmed = text.trim();
      setActiveQuery(trimmed);
      if (trimmed === '') return;
      const library = (libraries ?? []).find((l) => l.id === libraryId);
      if (!library) return;
      const mine = ++itemsRun.current;
      setItems('loading');
      setSelection([]);
      client
        .request('search', { library, query: trimmed })
        .then((result) => {
          if (mine !== itemsRun.current) return;
          setItems(result);
          announce(`${plural(result.items.length, 'result')} for ${trimmed}`);
        })
        .catch((error: unknown) => {
          if (mine === itemsRun.current) {
            setItems({
              items: [],
              truncated: false,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        });
    },
    [client, libraries],
  );

  const columns: Column<ZItem>[] = useMemo(
    () => [
      {
        id: 'item',
        header: 'Item',
        minWidth: 160,
        render: (item) => (
          <span class="zot-item">
            <Icon name={itemIcon(item.itemType)} />
            <span class="zot-item__text">
              <span class="zot-item__title">{item.title || 'Untitled'}</span>
              <span class="zot-item__detail acadus-muted">{itemDetail(item)}</span>
            </span>
            {trackedKeys.has(item.key) ? (
              <Icon name="check" tone="passed" label="In the bibliography" />
            ) : null}
          </span>
        ),
      },
    ],
    [trackedKeys],
  );

  const itemRows = items && items !== 'loading' ? items.items : [];
  const selectedItems = itemRows.filter((i) => selection.includes(i.key));
  const untracked = selectedItems.filter((i) => !trackedKeys.has(i.key));
  const allUntracked = itemRows.filter((i) => !trackedKeys.has(i.key));
  const collectionShown = activeQuery === '' && selectedCollection !== undefined;

  const add = useCallback(
    (
      list: readonly ZItem[],
      commandId = 'acadus.zotero.addToBibliography',
      extra: Record<string, unknown> = {},
    ) => {
      if (list.length === 0) return;
      setBusy(true);
      setStatus(`Adding ${plural(list.length, 'reference')}…`);
      client
        .request('command', {
          id: commandId,
          args: [extra.collectionName ? { items: list, ...extra } : list],
        })
        .then((result) => {
          if (typeof result === 'string' && result !== '') {
            setStatus(result);
            announce(result);
          } else setStatus('');
        })
        .catch((error: unknown) =>
          setStatus(error instanceof Error ? error.message : String(error)),
        )
        .finally(() => {
          setBusy(false);
          loadTracked();
        });
    },
    [client, loadTracked],
  );

  const itemContext = (item: ZItem, selected: readonly ZItem[]) => {
    const chosen = selected.some((s) => s.key === item.key) ? selected : [item];
    const missing = chosen.filter((i) => !trackedKeys.has(i.key));
    return {
      webviewSection: 'zoteroItem',
      zoteroMissingCount: missing.length,
      zoteroHasDoi: Boolean(chosen[0]?.doi),
      items: chosen,
      missing,
    };
  };

  if (!libraries || !connection) {
    return <EmptyState title="Loading libraries…" icon="loading" />;
  }
  if (!connection.connected) {
    return (
      <div class="zot-unreachable">
        <EmptyState
          title="Zotero isn't reachable"
          icon="debug-disconnect"
          actions={
            <>
              <LinkButton onClick={loadAll}>Retry</LinkButton>
              <LinkButton onClick={() => command('workbench.action.openSettings', 'acadus.zotero')}>
                Connection settings
              </LinkButton>
            </>
          }
        >
          Start the Zotero app and turn on Settings &gt; Advanced &gt; Allow other applications
        </EmptyState>
        <p class="acadus-muted zot-status">{connection.detail}</p>
      </div>
    );
  }

  const header =
    activeQuery !== ''
      ? items === 'loading' || items === undefined
        ? `Searching ${(libraries.find((l) => l.id === searchLibrary) ?? libraries[0])?.name ?? ''}…`
        : `${plural(items.items.length, 'result')} for “${activeQuery}” in ${(libraries.find((l) => l.id === searchLibrary) ?? libraries[0])?.name ?? ''}`
      : selectedCollection
        ? `${selectedCollection.name} (${plural(itemRows.length, 'item')}${items !== 'loading' && items?.truncated ? ', first 500 shown' : ''})`
        : 'Items';

  const itemsEmpty =
    items === 'loading' ? (
      <EmptyState title="Loading…" />
    ) : items?.error ? (
      <EmptyState title={items.error} icon="error" />
    ) : activeQuery !== '' ? (
      <EmptyState title={`Nothing matches “${activeQuery}”`} />
    ) : selectedCollection ? (
      <EmptyState title="This collection has no items" />
    ) : (
      <EmptyState title="Pick a collection on the left">or search the library above.</EmptyState>
    );

  const trackedCount = tracked?.entries.length ?? 0;
  const conflicts = tracked?.conflictCount ?? 0;

  return (
    <>
      <div class="zot-search">
        <Select
          label="Library to search"
          value={searchLibrary}
          options={libraries.map((l) => ({ value: l.id, label: l.name }))}
          onChange={(value) => {
            setSearchLibrary(value);
            if (activeQuery !== '') runSearch(activeQuery, value);
          }}
        />
        <TextField
          label="Search the library"
          placeholder="Search title, author, year"
          value={query}
          onInput={(value) => {
            setQuery(value);
            if (value.trim() === '' && activeQuery !== '') setActiveQuery('');
          }}
          onSubmit={(value) => runSearch(value, searchLibrary)}
          onCancel={() => {
            setQuery('');
            setActiveQuery('');
          }}
        />
      </div>
      <Toolbar label="Zotero actions">
        <IconButton
          icon="add"
          label="Add to Bibliography"
          disabled={untracked.length === 0 || busy}
          onClick={() => add(untracked)}
        >
          Add
        </IconButton>
        <IconButton
          icon="library"
          label="Add All in Collection"
          disabled={!collectionShown || allUntracked.length === 0 || busy}
          onClick={() =>
            add(allUntracked, 'acadus.zotero.addAllInCollection', {
              collectionName: selectedCollection?.name ?? '',
              libraryName: selectedLibraryOfNode?.name ?? '',
            })
          }
        />
        <ToolbarSeparator />
        <IconButton
          icon="link-external"
          label="Open in Zotero"
          disabled={selectedItems.length === 0}
          onClick={() => command('acadus.zotero.openInZotero', selectedItems[0])}
        />
      </Toolbar>
      {status !== '' ? (
        <p class="zot-status acadus-muted" role="status">
          {status}
        </p>
      ) : null}
      <SplitPane
        id="zotero-main"
        orientation="vertical"
        initial={0.28}
        minSize={70}
        first={
          <div class="zot-pane">
            <PaneHeader title="Collections" />
            <div class="zot-scroll">
              <Tree
                label="Collections"
                nodes={tree}
                expanded={expanded}
                onExpandedChange={setExpanded}
                selected={node ?? undefined}
                onSelect={(id) => {
                  setNode(id);
                  // Selecting a collection clears the search.
                  if (query !== '' || activeQuery !== '') {
                    setQuery('');
                    setActiveQuery('');
                  }
                }}
              />
            </div>
          </div>
        }
        second={
          <SplitPane
            id="zotero-lists"
            orientation="vertical"
            initial={0.6}
            minSize={70}
            first={
              <div class="zot-pane">
                <PaneHeader title={header} id="zot-items-header" />
                <Table
                  label="Items"
                  columns={columns}
                  rows={itemRows}
                  rowKey={(item) => item.key}
                  rowHeight={40}
                  multiple
                  selection={selection}
                  onSelectionChange={setSelection}
                  onActivate={(item) => command('acadus.zotero.openInZotero', item)}
                  rowTitle={(item) => item.title}
                  rowLabel={(item) =>
                    `${item.title || 'Untitled'}, ${itemDetail(item)}${trackedKeys.has(item.key) ? ', in the bibliography' : ''}`
                  }
                  rowContext={itemContext}
                  empty={itemsEmpty}
                />
              </div>
            }
            second={
              <div class="zot-pane">
                <PaneHeader
                  title={`In ${tracked?.bibName ?? 'the .bib file'}`}
                  detail={`(${trackedCount})${conflicts > 0 ? `, ${plural(conflicts, 'conflict')}` : ''}`}
                  actions={
                    <>
                      {conflicts > 0 ? (
                        <IconButton
                          icon="git-merge"
                          label="Resolve conflicts"
                          title="Review entries that changed outside Acadus"
                          onClick={() => command('acadus.zotero.resolveConflicts')}
                        >
                          Resolve {conflicts}…
                        </IconButton>
                      ) : null}
                      <IconButton
                        icon="trash"
                        label="Remove from Bibliography"
                        disabled={trackedSel.length === 0}
                        onClick={() => {
                          const keys = (tracked?.entries ?? [])
                            .filter((t) => trackedSel.includes(t.zoteroKey))
                            .map((t) => t.citeKey);
                          client
                            .request('command', {
                              id: 'acadus.zotero.removeFromBibliography',
                              args: [keys.map((citeKey) => ({ citeKey }))],
                            })
                            .then((result) => typeof result === 'string' && setStatus(result))
                            .catch(() => undefined)
                            .finally(loadTracked);
                        }}
                      />
                    </>
                  }
                />
                {conflicts > 0 ? (
                  <Banner tone="warning">
                    {plural(conflicts, 'entry')} changed outside Acadus.
                  </Banner>
                ) : null}
                <Table
                  label="References in the bibliography"
                  columns={trackedColumns}
                  rows={tracked?.entries ?? []}
                  rowKey={(t) => t.zoteroKey}
                  rowHeight={40}
                  multiple
                  selection={trackedSel}
                  onSelectionChange={setTrackedSel}
                  rowContext={(t) => ({ webviewSection: 'zoteroTracked', citeKey: t.citeKey })}
                  empty={
                    <EmptyState title="No references added yet">
                      Add papers from a collection or a search above.
                    </EmptyState>
                  }
                />
              </div>
            }
          />
        }
      />
    </>
  );
}

const trackedColumns: Column<ZTracked>[] = [
  {
    id: 'ref',
    header: 'Reference',
    minWidth: 160,
    render: (t) => {
      const look = TRACKED_ICON[t.status];
      return (
        <span class="zot-item">
          <Icon name={look.icon} tone={look.tone} label={look.label} />
          <span class="zot-item__text">
            <span class="zot-item__title">{t.citeKey}</span>
            <span class="zot-item__detail acadus-muted">
              {t.title}
              {t.libraryName ? ` · ${t.libraryName}` : ''}
              {TRACKED_MARK[t.status] ? (
                <span class="zot-mark"> {TRACKED_MARK[t.status]}</span>
              ) : null}
            </span>
          </span>
        </span>
      );
    },
  },
];
