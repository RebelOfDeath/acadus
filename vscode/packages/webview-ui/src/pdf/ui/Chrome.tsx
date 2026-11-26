import { useRef } from 'preact/hooks';
import type { ZoomMode } from '../protocol';
import { zoomLabel } from '../model/layout';
import { TEXT } from './texts';
import { useStore, type AppState, type Store } from './store';

/** What the chrome can ask for. The page column and the host are behind these. */
export interface Actions {
  prevPage: () => void;
  nextPage: () => void;
  goToPage: (n: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  setZoom: (mode: ZoomMode) => void;
  openFind: () => void;
  closeFind: () => void;
  find: (query: string, matchCase: boolean) => void;
  findNext: (direction: 1 | -1) => void;
  forwardSync: () => void;
  toggleFollow: () => void;
  compile: () => void;
  showLog: () => void;
  openExternal: () => void;
  dismissHint: () => void;
}

const PRESETS = [25, 50, 75, 100, 125, 150, 200, 300, 400];

function zoomOptions(mode: ZoomMode, scale: number): { value: string; label: string }[] {
  const out = [
    { value: 'width', label: 'Fit width' },
    { value: 'page', label: 'Fit page' },
    ...PRESETS.map((p) => ({ value: String(p), label: `${p}%` })),
  ];
  if (typeof mode === 'number') {
    const pct = String(Math.round(scale * 100));
    if (!PRESETS.includes(Number(pct))) out.push({ value: pct, label: zoomLabel(scale) });
  }
  return out;
}

function zoomValue(mode: ZoomMode, scale: number): string {
  return typeof mode === 'string' ? mode : String(Math.round(scale * 100));
}

export function Toolbar({ store, actions }: { store: Store<AppState>; actions: Actions }) {
  const s = useStore(store);
  const hasDoc = s.ui.pages > 0;
  const options = zoomOptions(s.ui.zoomMode, s.ui.scale);
  const value = zoomValue(s.ui.zoomMode, s.ui.scale);
  return (
    <div class="toolbar" role="toolbar" aria-label="PDF viewer">
      <vscode-toolbar-button
        icon="chevron-up"
        label="Previous page"
        title="Previous page"
        disabled={!hasDoc}
        onClick={() => actions.prevPage()}
      />
      <PageBox page={s.ui.page} pages={s.ui.pages} onGo={actions.goToPage} disabled={!hasDoc} />
      <vscode-toolbar-button
        icon="chevron-down"
        label="Next page"
        title="Next page"
        disabled={!hasDoc}
        onClick={() => actions.nextPage()}
      />
      <span class="sep" role="separator" />
      <vscode-toolbar-button
        icon="zoom-out"
        label="Zoom out"
        title="Zoom out (Ctrl or Cmd and minus)"
        onClick={() => actions.zoomOut()}
      />
      <vscode-single-select
        class="zoom"
        aria-label="Zoom"
        value={value}
        key={options.length}
        onChange={(e: Event) => {
          const v = (e.currentTarget as HTMLInputElement).value;
          actions.setZoom(v === 'width' || v === 'page' ? v : Number(v) / 100);
        }}
      >
        {options.map((o) => (
          <vscode-option key={o.value} value={o.value} selected={o.value === value}>
            {o.label}
          </vscode-option>
        ))}
      </vscode-single-select>
      <vscode-toolbar-button
        icon="zoom-in"
        label="Zoom in"
        title="Zoom in (Ctrl or Cmd and plus)"
        onClick={() => actions.zoomIn()}
      />
      <span class="spacer" />
      <vscode-toolbar-button
        icon="search"
        label="Find in PDF"
        title="Find in PDF (Ctrl or Cmd and F)"
        onClick={() => actions.openFind()}
      />
      {s.canSync && (
        <>
          <vscode-toolbar-button
            icon="target"
            label="Scroll to the caret in the source"
            title="Scroll to the caret in the source (SyncTeX forward search)"
            onClick={() => actions.forwardSync()}
          />
          <vscode-toolbar-button
            icon="eye"
            label="Follow the caret"
            title="Follow the caret in the source"
            toggleable
            checked={s.followCaret}
            onChange={() => actions.toggleFollow()}
          />
        </>
      )}
      {s.canCompile && (
        <vscode-toolbar-button
          icon="play"
          label="Compile the manuscript"
          title="Compile the manuscript"
          disabled={s.compiling}
          onClick={() => actions.compile()}
        />
      )}
    </div>
  );
}

function PageBox({
  page,
  pages,
  onGo,
  disabled,
}: {
  page: number;
  pages: number;
  onGo: (n: number) => void;
  disabled: boolean;
}) {
  const ref = useRef<HTMLInputElement | null>(null);
  return (
    <span class="pagebox">
      <vscode-textfield
        class="page-input"
        aria-label="Page number"
        value={String(page)}
        disabled={disabled}
        ref={ref}
        onKeyDown={(e: KeyboardEvent) => {
          const field = e.currentTarget as HTMLInputElement;
          if (e.key === 'Enter') {
            const n = Number.parseInt(field.value, 10);
            if (Number.isFinite(n)) onGo(n);
          } else if (e.key === 'Escape') {
            field.value = String(page);
          }
        }}
        onFocus={(e: FocusEvent) => (e.currentTarget as HTMLInputElement).select?.()}
      />
      <span class="page-count" aria-label="Page count">
        of {pages}
      </span>
    </span>
  );
}

export function FindBar({ store, actions }: { store: Store<AppState>; actions: Actions }) {
  const s = useStore(store);
  if (!s.findOpen) return null;
  const f = s.ui.find;
  const status =
    f.query.trim() === ''
      ? ''
      : f.count === 0
        ? f.searching
          ? 'Searching…'
          : 'No results'
        : `${(f.current ?? 0) + 1} of ${f.count}${f.searching ? '+' : ''}`;
  return (
    <div class="findbar" role="search" aria-label="Find in PDF">
      <vscode-textfield
        class="find-input"
        aria-label="Find in PDF"
        placeholder="Find"
        value={f.query}
        onInput={(e: Event) =>
          actions.find((e.currentTarget as HTMLInputElement).value, f.matchCase)
        }
        onKeyDown={(e: KeyboardEvent) => {
          if (e.key === 'Enter') actions.findNext(e.shiftKey ? -1 : 1);
          else if (e.key === 'Escape') actions.closeFind();
        }}
      />
      <vscode-toolbar-button
        toggleable
        checked={f.matchCase}
        label="Match case"
        title="Match case"
        onChange={() => actions.find(f.query, !f.matchCase)}
      >
        Aa
      </vscode-toolbar-button>
      <span class="find-count" role="status" aria-live="polite">
        {status}
      </span>
      <vscode-toolbar-button
        icon="arrow-up"
        label="Previous match"
        title="Previous match (Shift+Enter)"
        onClick={() => actions.findNext(-1)}
      />
      <vscode-toolbar-button
        icon="arrow-down"
        label="Next match"
        title="Next match (Enter)"
        onClick={() => actions.findNext(1)}
      />
      <vscode-toolbar-button
        icon="close"
        label="Close find"
        title="Close (Escape)"
        onClick={() => actions.closeFind()}
      />
    </div>
  );
}

export function Banners({ store, actions }: { store: Store<AppState>; actions: Actions }) {
  const s = useStore(store);
  return (
    <>
      {s.canCompile && s.stale && (
        <div class="banner warning" role="status">
          <vscode-icon name="warning" />
          <span class="banner-text">{TEXT.stale}</span>
          <vscode-button
            class="banner-action"
            disabled={s.compiling}
            onClick={() => actions.compile()}
          >
            {s.compiling ? TEXT.compiling : TEXT.compile}
          </vscode-button>
        </div>
      )}
      {s.hint && (
        <div class="banner info" role="status">
          <vscode-icon name="info" />
          <span class="banner-text">{s.hint}</span>
          <vscode-toolbar-button
            icon="close"
            label="Dismiss"
            title="Dismiss"
            onClick={() => actions.dismissHint()}
          />
        </div>
      )}
      {s.needsData && !s.status && !s.compileError && (
        <div class="banner warning" role="alert">
          <vscode-icon name="warning" />
          <span class="banner-text">{s.needsData}</span>
          <vscode-button class="banner-action" onClick={() => actions.openExternal()}>
            Open externally
          </vscode-button>
        </div>
      )}
    </>
  );
}

export function Overlay({ store, actions }: { store: Store<AppState>; actions: Actions }) {
  const s = useStore(store);
  return (
    <>
      {s.compileError ? (
        <div class="card error" role="alert">
          <div class="card-title">{TEXT.compileFailed}</div>
          <div class="card-summary">{s.compileError.summary}</div>
          <pre tabIndex={0} aria-label="Compile log">
            {s.compileError.log}
          </pre>
          <div class="card-actions">
            <vscode-button onClick={() => actions.compile()} disabled={s.compiling}>
              {s.compiling ? TEXT.compiling : 'Compile again'}
            </vscode-button>
            <vscode-button secondary onClick={() => actions.showLog()}>
              Show log
            </vscode-button>
          </div>
        </div>
      ) : s.status ? (
        <div class={`card ${s.status.kind}`} role={s.status.kind === 'error' ? 'alert' : 'status'}>
          <div class="card-title">{s.status.text}</div>
          {s.status.log && (
            <pre tabIndex={0} aria-label="Details">
              {s.status.log}
            </pre>
          )}
          {s.canCompile && s.status.text === TEXT.noPdf && (
            <div class="card-actions">
              <vscode-button onClick={() => actions.compile()} disabled={s.compiling}>
                {s.compiling ? TEXT.compiling : TEXT.compile}
              </vscode-button>
            </div>
          )}
        </div>
      ) : null}
      {s.toast && (
        <div class="toast" role="status" aria-live="polite">
          {s.toast}
        </div>
      )}
    </>
  );
}
