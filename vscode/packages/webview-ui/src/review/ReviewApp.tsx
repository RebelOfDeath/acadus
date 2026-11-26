import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Button } from '../kit/components/Button';
import { EmptyState } from '../kit/components/EmptyState';
import { Icon } from '../kit/components/Icon';
import { useClient, useHostListener } from '../kit/host';
import { DiffView, type DiffHandlers } from './DiffView';
import {
  expandChangeBlock,
  expandHidden,
  fileCounts,
  firstCursorOf,
  moveCursor,
  splitPath,
  totalCounts,
  withAll,
  withFile,
  withHunk,
  withStop,
  type Cursor,
} from './model';
import type {
  FileState,
  ReviewFileView,
  ReviewInit,
  ReviewLayout,
  ReviewProtocol,
} from './protocol';

const STATUS_ICON: Record<string, { icon: string; label: string }> = {
  added: { icon: 'diff-added', label: 'Added' },
  removed: { icon: 'diff-removed', label: 'Removed' },
  modified: { icon: 'diff-modified', label: 'Modified' },
  identical: { icon: 'pass', label: 'Unchanged' },
  binary: { icon: 'file-binary', label: 'Binary' },
};

export function ReviewApp() {
  const client = useClient<ReviewProtocol>();
  const [init, setInit] = useState<ReviewInit | undefined>();
  const [files, setFiles] = useState<ReviewFileView[]>([]);
  const [state, setState] = useState<FileState[]>([]);
  const [selected, setSelected] = useState(0);
  const [layout, setLayout] = useState<ReviewLayout>('side-by-side');
  const [cursor, setCursor] = useState<Cursor | undefined>();
  const stateRef = useRef<FileState[]>([]);
  const filesRef = useRef<ReviewFileView[]>([]);
  const mainRef = useRef<HTMLElement>(null);
  const cursorRef = useRef<Cursor | undefined>(cursor);
  const selectedRef = useRef(selected);
  const layoutRef = useRef<ReviewLayout>('side-by-side');

  filesRef.current = files;
  cursorRef.current = cursor;
  selectedRef.current = selected;

  const commit = useCallback(
    (next: FileState[]) => {
      stateRef.current = next;
      setState(next);
      client.notify('state', { state: next });
    },
    [client],
  );

  const choose = useCallback(
    (file: number) => {
      setSelected(file);
      setCursor(firstCursorOf(filesRef.current, file));
      client.notify('select', { file });
    },
    [client],
  );

  const goTo = useCallback(
    (stop: Cursor | undefined) => {
      if (!stop) return;
      setCursor(stop);
      if (selectedRef.current !== stop.file) client.notify('select', { file: stop.file });
      setSelected(stop.file);
    },
    [client],
  );

  const toggleLayout = useCallback(() => {
    const next: ReviewLayout = layoutRef.current === 'inline' ? 'side-by-side' : 'inline';
    setLayout(next);
    layoutRef.current = next;
    client.notify('layout', { layout: next });
  }, [client]);

  const setStop = useCallback(
    (stop: Cursor | undefined, accepted: boolean) => {
      if (!stop) return;
      commit(withStop(filesRef.current, stateRef.current, stop, accepted));
    },
    [commit],
  );

  // The host answers `ready` (sent by the page's bootstrap) with the files and the choices so far.
  useHostListener<ReviewProtocol, 'init'>('init', (data) => {
    setInit(data);
    setFiles(data.files);
    setState(data.state);
    stateRef.current = data.state;
    setLayout(data.layout);
    layoutRef.current = data.layout;
    const first = Math.min(data.selectedFile, Math.max(0, data.files.length - 1));
    setSelected(first);
    setCursor(firstCursorOf(data.files, first) ?? firstCursorOf(data.files, 0));
  });

  // The bootstrap sends `ready` as soon as the page is mounted, which can be before the listeners above are
  // subscribed (effects run after the first paint) and the host's answer would be lost. Ask once more, now
  // that they are; the host answers each `ready` with the state, so a second answer does no harm.
  useEffect(() => {
    client.notify('ready');
  }, [client]);

  useHostListener<ReviewProtocol, 'command'>('command', ({ command }) => {
    switch (command) {
      case 'nextHunk':
        goTo(moveCursor(filesRef.current, cursorRef.current, 1));
        break;
      case 'previousHunk':
        goTo(moveCursor(filesRef.current, cursorRef.current, -1));
        break;
      case 'toggleLayout':
        toggleLayout();
        break;
      case 'acceptHunk':
        setStop(cursorRef.current, true);
        break;
      case 'rejectHunk':
        setStop(cursorRef.current, false);
        break;
    }
  });

  // Keep the focused hunk in view.
  useEffect(() => {
    if (!cursor) return;
    const el = mainRef.current?.querySelector<HTMLElement>(`[data-hunk="${cursor.hunk}"]`);
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [cursor, selected]);

  const readOnly = init?.readOnly === true;

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase() ?? '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable)
        return;
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        if (!readOnly) {
          event.preventDefault();
          client.notify('apply', { state: stateRef.current });
        }
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const move = (direction: 1 | -1): void => {
        event.preventDefault();
        goTo(moveCursor(filesRef.current, cursorRef.current, direction));
      };
      switch (event.key) {
        case 'j':
        case 'n':
          move(1);
          break;
        case 'k':
        case 'p':
          move(-1);
          break;
        case 'a':
          if (!readOnly) {
            event.preventDefault();
            setStop(cursorRef.current, true);
          }
          break;
        case 'r':
          if (!readOnly) {
            event.preventDefault();
            setStop(cursorRef.current, false);
          }
          break;
        case 'A':
          if (!readOnly) {
            event.preventDefault();
            commit(withFile(filesRef.current, stateRef.current, selectedRef.current, true));
          }
          break;
        case 'R':
          if (!readOnly) {
            event.preventDefault();
            commit(withFile(filesRef.current, stateRef.current, selectedRef.current, false));
          }
          break;
        case ']':
          event.preventDefault();
          choose(Math.min(filesRef.current.length - 1, selectedRef.current + 1));
          break;
        case '[':
          event.preventDefault();
          choose(Math.max(0, selectedRef.current - 1));
          break;
        case 'i':
          event.preventDefault();
          toggleLayout();
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [choose, client, commit, goTo, readOnly, setStop, toggleLayout]);

  const handlers: DiffHandlers = useMemo(
    () => ({
      onSetHunk: (file, hunk, accepted) => {
        setCursor({ file, hunk });
        commit(withHunk(stateRef.current, file, hunk, accepted));
      },
      onSetWhole: (file, accepted) => {
        setCursor({ file, hunk: 0 });
        commit(withFile(filesRef.current, stateRef.current, file, accepted));
      },
      onFocusStop: (stop) => setCursor(stop),
      onExpand: (file, block) => {
        void client
          .request('expand', {
            file: file.id,
            currentStart: block.currentStart,
            incomingStart: block.incomingStart,
            count: block.count,
          })
          .then((answer) => {
            if (!answer) return;
            setFiles((current) =>
              current.map((entry) =>
                entry.id === file.id
                  ? expandHidden(entry, block.currentStart, answer.lines, answer.remaining)
                  : entry,
              ),
            );
          });
      },
      onExpandChange: (file, hunk) => {
        void client.request('expandChange', { file: file.id, hunk }).then((answer) => {
          if (!answer) return;
          setFiles((current) =>
            current.map((entry) =>
              entry.id === file.id
                ? expandChangeBlock(entry, hunk, answer.current, answer.incoming)
                : entry,
            ),
          );
        });
      },
      onExpandWhole: (file) => {
        void client.request('expandWhole', { file: file.id }).then((answer) => {
          if (!answer) return;
          setFiles((current) =>
            current.map((entry) =>
              entry.id === file.id && entry.whole
                ? { ...entry, whole: { ...entry.whole, lines: answer.lines, more: answer.more } }
                : entry,
            ),
          );
        });
      },
    }),
    [client, commit],
  );

  if (!init) {
    return (
      <div class="review">
        <EmptyState title="Loading the changes" />
      </div>
    );
  }

  const totals = totalCounts(files, state);
  const file = files[selected];
  const fileState = state[selected];
  const counts = file ? fileCounts(file, fileState) : { accepted: 0, total: 0 };
  const allAccepted = totals.total > 0 && totals.accepted === totals.total;

  return (
    <div class="review">
      <header class="toolbar">
        <div class="toolbar-heading">
          <h1>{init.title}</h1>
          <p class="subtitle">
            {init.summary ? `${init.summary} ` : ''}
            {readOnly
              ? 'These changes are shown for reading.'
              : 'Accept the changes you want. Changes you do not accept are left as they are.'}
          </p>
        </div>
        <div class="toolbar-actions">
          {!readOnly && (
            <span class="tally" aria-live="polite">
              {totals.accepted} of {totals.total} {totals.total === 1 ? 'change' : 'changes'}{' '}
              accepted
            </span>
          )}
          <div class="seg" role="group" aria-label="Layout">
            <button
              type="button"
              class="seg-btn"
              aria-pressed={layout === 'side-by-side'}
              title="Show current and incoming side by side (I)"
              onClick={() => layout !== 'side-by-side' && toggleLayout()}
            >
              <Icon name="split-horizontal" />
              Side by side
            </button>
            <button
              type="button"
              class="seg-btn"
              aria-pressed={layout === 'inline'}
              title="Show changes in one column (I)"
              onClick={() => layout !== 'inline' && toggleLayout()}
            >
              <Icon name="list-flat" />
              Inline
            </button>
          </div>
          {!readOnly && (
            <>
              <Button
                secondary
                disabled={totals.total === 0 || allAccepted}
                onClick={() => commit(withAll(files, stateRef.current, true))}
              >
                Accept All
              </Button>
              <Button
                secondary
                disabled={totals.accepted === 0}
                onClick={() => commit(withAll(files, stateRef.current, false))}
              >
                Reject All
              </Button>
            </>
          )}
          <Button secondary onClick={() => client.notify('discard')}>
            {readOnly ? 'Close' : init.discardLabel}
          </Button>
          {!readOnly && (
            <Button onClick={() => client.notify('apply', { state: stateRef.current })}>
              {init.applyLabel}
            </Button>
          )}
        </div>
      </header>

      {files.length === 0 ? (
        <EmptyState icon="check" title="Nothing to review">
          The offer has no files.
        </EmptyState>
      ) : (
        <div class="body">
          <nav class="files" aria-label="Changed files">
            <ul role="listbox" aria-label="Files">
              {files.map((entry) => {
                const status = STATUS_ICON[entry.kind] ?? STATUS_ICON['modified']!;
                const { dir, name } = splitPath(entry.path);
                const c = fileCounts(entry, state[entry.id]);
                return (
                  <li key={entry.id} role="option" aria-selected={entry.id === selected}>
                    <button
                      type="button"
                      class={`file-item ${entry.kind}${entry.id === selected ? ' selected' : ''}`}
                      aria-label={`${entry.prefix ? `${entry.prefix} ` : ''}${entry.path}${c.total ? `, ${c.accepted} of ${c.total} accepted` : ''}`}
                      title={`${status.label}: ${entry.path}`}
                      onClick={() => choose(entry.id)}
                    >
                      <span class={`status ${entry.kind}`}>
                        <Icon name={status.icon} />
                      </span>
                      <span class="file-name">
                        <span class="base">{name}</span>
                        {dir && <span class="dir">{dir}</span>}
                      </span>
                      {c.total > 0 && !readOnly && (
                        <span class={`count${c.accepted === c.total ? ' done' : ''}`}>
                          {c.accepted === c.total ? (
                            <Icon name="check" />
                          ) : (
                            `${c.accepted}/${c.total}`
                          )}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>
          <main class="main" ref={mainRef}>
            {file && (
              <>
                <div class="file-header">
                  <div class="file-title">
                    <span class={`status ${file.kind}`}>
                      <Icon name={STATUS_ICON[file.kind]?.icon ?? 'diff-modified'} />
                    </span>
                    <span class="file-path" title={file.path}>
                      {file.path}
                    </span>
                    <span class="file-kind">{STATUS_ICON[file.kind]?.label}</span>
                    {file.endings && (
                      <span class="tag" title="The line endings of the two versions differ">
                        {file.endings.current} to {file.endings.incoming}
                      </span>
                    )}
                  </div>
                  {!readOnly && counts.total > 0 && (
                    <div class="file-actions">
                      <button
                        type="button"
                        class="link-btn"
                        disabled={counts.accepted === counts.total}
                        onClick={() => commit(withFile(files, stateRef.current, file.id, true))}
                      >
                        <Icon name="check-all" />
                        Accept all in file
                      </button>
                      <button
                        type="button"
                        class="link-btn"
                        disabled={counts.accepted === 0}
                        onClick={() => commit(withFile(files, stateRef.current, file.id, false))}
                      >
                        <Icon name="discard" />
                        Reject all in file
                      </button>
                    </div>
                  )}
                </div>
                <DiffView
                  file={file}
                  state={fileState}
                  layout={layout}
                  readOnly={readOnly}
                  cursor={cursor}
                  handlers={handlers}
                />
              </>
            )}
          </main>
        </div>
      )}

      <footer class="hints" aria-label="Keyboard shortcuts">
        <span>
          <kbd>J</kbd> <kbd>K</kbd> next and previous change
        </span>
        {!readOnly && (
          <>
            <span>
              <kbd>A</kbd> accept
            </span>
            <span>
              <kbd>R</kbd> reject
            </span>
            <span>
              <kbd>Shift</kbd>+<kbd>A</kbd> or <kbd>R</kbd> all in file
            </span>
          </>
        )}
        <span>
          <kbd>[</kbd> <kbd>]</kbd> file
        </span>
        <span>
          <kbd>I</kbd> layout
        </span>
        {!readOnly && (
          <span>
            <kbd>Ctrl</kbd>+<kbd>Enter</kbd> apply
          </span>
        )}
      </footer>
    </div>
  );
}
