import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Codicon } from '../shared/Codicon';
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
  ReviewHostMessage,
  ReviewInit,
  ReviewLayout,
  ReviewWebviewMessage,
} from './protocol';

export interface ReviewAppProps {
  /** Send a message to the extension. */
  post: (message: ReviewWebviewMessage) => void;
  /** Receive messages from the extension. Returns a function that stops the subscription. */
  listen: (listener: (message: ReviewHostMessage) => void) => () => void;
}

const STATUS_ICON: Record<string, { icon: string; label: string }> = {
  added: { icon: 'diff-added', label: 'Added' },
  removed: { icon: 'diff-removed', label: 'Removed' },
  modified: { icon: 'diff-modified', label: 'Modified' },
  identical: { icon: 'pass', label: 'Unchanged' },
  binary: { icon: 'file-binary', label: 'Binary' },
};

export function ReviewApp({ post, listen }: ReviewAppProps) {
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

  filesRef.current = files;
  cursorRef.current = cursor;
  selectedRef.current = selected;

  const commit = useCallback(
    (next: FileState[]) => {
      stateRef.current = next;
      setState(next);
      post({ type: 'state', state: next });
    },
    [post],
  );

  const choose = useCallback(
    (file: number) => {
      setSelected(file);
      setCursor(firstCursorOf(filesRef.current, file));
      post({ type: 'select', file });
    },
    [post],
  );

  const goTo = useCallback(
    (stop: Cursor | undefined) => {
      if (!stop) return;
      setCursor(stop);
      setSelected((current) => {
        if (current !== stop.file) post({ type: 'select', file: stop.file });
        return stop.file;
      });
    },
    [post],
  );

  const toggleLayout = useCallback(() => {
    setLayout((current) => {
      const next: ReviewLayout = current === 'inline' ? 'side-by-side' : 'inline';
      post({ type: 'layout', layout: next });
      return next;
    });
  }, [post]);

  const setStop = useCallback(
    (stop: Cursor | undefined, accepted: boolean) => {
      if (!stop) return;
      commit(withStop(filesRef.current, stateRef.current, stop, accepted));
    },
    [commit],
  );

  useEffect(
    () =>
      listen((message) => {
        switch (message.type) {
          case 'init': {
            const data = message.init;
            setInit(data);
            setFiles(data.files);
            setState(data.state);
            stateRef.current = data.state;
            setLayout(data.layout);
            const first = Math.min(data.selectedFile, Math.max(0, data.files.length - 1));
            setSelected(first);
            setCursor(firstCursorOf(data.files, first) ?? firstCursorOf(data.files, 0));
            break;
          }
          case 'expanded':
            setFiles((current) =>
              current.map((file) =>
                file.id === message.file
                  ? expandHidden(file, message.currentStart, message.lines, message.remaining)
                  : file,
              ),
            );
            break;
          case 'expandedChange':
            setFiles((current) =>
              current.map((file) =>
                file.id === message.file
                  ? expandChangeBlock(file, message.hunk, message.current, message.incoming)
                  : file,
              ),
            );
            break;
          case 'expandedWhole':
            setFiles((current) =>
              current.map((file) =>
                file.id === message.file && file.whole
                  ? { ...file, whole: { ...file.whole, lines: message.lines, more: message.more } }
                  : file,
              ),
            );
            break;
          case 'command':
            switch (message.command) {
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
            break;
        }
      }),
    // The listener reads refs and stable callbacks only.
    [listen],
  );

  useEffect(() => {
    post({ type: 'ready' });
  }, [post]);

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
          post({ type: 'apply', state: stateRef.current });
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
  }, [choose, commit, goTo, post, readOnly, setStop, toggleLayout]);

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
      onExpand: (file, block) =>
        post({
          type: 'expand',
          file: file.id,
          currentStart: block.currentStart,
          incomingStart: block.incomingStart,
          count: block.count,
        }),
      onExpandChange: (file, hunk) => post({ type: 'expandChange', file: file.id, hunk }),
      onExpandWhole: (file) => post({ type: 'expandWhole', file: file.id }),
    }),
    [commit, post],
  );

  if (!init) {
    return (
      <div class="review loading" role="status">
        Loading the changes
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
              <Codicon name="split-horizontal" />
              Side by side
            </button>
            <button
              type="button"
              class="seg-btn"
              aria-pressed={layout === 'inline'}
              title="Show changes in one column (I)"
              onClick={() => layout !== 'inline' && toggleLayout()}
            >
              <Codicon name="list-flat" />
              Inline
            </button>
          </div>
          {!readOnly && (
            <>
              <vscode-button
                secondary
                disabled={totals.total === 0 || allAccepted}
                onClick={() => commit(withAll(files, stateRef.current, true))}
              >
                Accept All
              </vscode-button>
              <vscode-button
                secondary
                disabled={totals.accepted === 0}
                onClick={() => commit(withAll(files, stateRef.current, false))}
              >
                Reject All
              </vscode-button>
            </>
          )}
          <vscode-button secondary onClick={() => post({ type: 'discard' })}>
            {readOnly ? 'Close' : init.discardLabel}
          </vscode-button>
          {!readOnly && (
            <vscode-button onClick={() => post({ type: 'apply', state: stateRef.current })}>
              {init.applyLabel}
            </vscode-button>
          )}
        </div>
      </header>

      {files.length === 0 ? (
        <div class="notice empty">
          <Codicon name="check" />
          <div class="notice-title">Nothing to review</div>
        </div>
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
                        <Codicon name={status.icon} />
                      </span>
                      <span class="file-name">
                        <span class="base">{name}</span>
                        {dir && <span class="dir">{dir}</span>}
                      </span>
                      {c.total > 0 && !readOnly && (
                        <span class={`count${c.accepted === c.total ? ' done' : ''}`}>
                          {c.accepted === c.total ? (
                            <Codicon name="check" />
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
                      <Codicon name={STATUS_ICON[file.kind]?.icon ?? 'diff-modified'} />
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
                        <Codicon name="check-all" />
                        Accept all in file
                      </button>
                      <button
                        type="button"
                        class="link-btn"
                        disabled={counts.accepted === 0}
                        onClick={() => commit(withFile(files, stateRef.current, file.id, false))}
                      >
                        <Codicon name="discard" />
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
