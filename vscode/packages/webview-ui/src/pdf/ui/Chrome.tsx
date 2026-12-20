import {
  Banner,
  Button,
  EmptyState,
  IconButton,
  Select,
  TextField,
  Toolbar,
  ToolbarSeparator,
  ToolbarSpacer,
} from '../../kit';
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

export function zoomOptions(mode: ZoomMode, scale: number): { value: string; label: string }[] {
  const out = [
    { value: 'width', label: 'Fit width' },
    { value: 'page', label: 'Fit page' },
    ...PRESETS.map((p) => ({ value: String(p), label: `${p}%` })),
  ];
  if (typeof mode === 'number') {
    const pct = Math.round(scale * 100);
    if (!PRESETS.includes(pct)) out.push({ value: String(pct), label: zoomLabel(scale) });
  }
  return out;
}

export function zoomValue(mode: ZoomMode, scale: number): string {
  return typeof mode === 'string' ? mode : String(Math.round(scale * 100));
}

export function ViewerToolbar({ store, actions }: { store: Store<AppState>; actions: Actions }) {
  const s = useStore(store);
  const hasDoc = s.ui.pages > 0;
  return (
    <Toolbar label="PDF viewer" class="pdf-toolbar">
      <IconButton
        icon="chevron-up"
        label="Previous page"
        disabled={!hasDoc}
        onClick={actions.prevPage}
      />
      <span class="pdf-pagebox">
        <TextField
          label="Page number"
          value={String(s.ui.page)}
          disabled={!hasDoc}
          onInput={() => undefined}
          onSubmit={(value) => {
            const n = Number.parseInt(value, 10);
            if (Number.isFinite(n)) actions.goToPage(n);
          }}
        />
        <span class="acadus-muted" aria-label="Page count">
          of {s.ui.pages}
        </span>
      </span>
      <IconButton
        icon="chevron-down"
        label="Next page"
        disabled={!hasDoc}
        onClick={actions.nextPage}
      />
      <ToolbarSeparator />
      <IconButton
        icon="zoom-out"
        label="Zoom out"
        title="Zoom out (Ctrl or Cmd and minus)"
        onClick={actions.zoomOut}
      />
      <span class="pdf-zoom">
        <Select
          label="Zoom"
          value={zoomValue(s.ui.zoomMode, s.ui.scale)}
          options={zoomOptions(s.ui.zoomMode, s.ui.scale)}
          onChange={(v) => actions.setZoom(v === 'width' || v === 'page' ? v : Number(v) / 100)}
        />
      </span>
      <IconButton
        icon="zoom-in"
        label="Zoom in"
        title="Zoom in (Ctrl or Cmd and plus)"
        onClick={actions.zoomIn}
      />
      <ToolbarSpacer />
      <IconButton
        icon="search"
        label="Find in PDF"
        title="Find in PDF (Ctrl or Cmd and F)"
        onClick={actions.openFind}
      />
      {s.canSync && (
        <>
          <IconButton
            icon="target"
            label="Scroll to the caret in the source"
            title="Scroll to the caret in the source (SyncTeX forward search)"
            onClick={actions.forwardSync}
          />
          <IconButton
            icon="eye"
            label="Follow the caret"
            title="Follow the caret in the source"
            pressed={s.followCaret}
            onClick={actions.toggleFollow}
          />
        </>
      )}
      {s.canCompile && (
        <IconButton
          icon="play"
          label="Compile the manuscript"
          disabled={s.compiling}
          onClick={actions.compile}
        />
      )}
    </Toolbar>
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
    <div
      class="acadus-toolbar pdf-findbar"
      role="search"
      aria-label="Find in PDF"
      // Shift+Enter goes to the previous match; the text field alone would treat it as Enter.
      onKeyDownCapture={(e: KeyboardEvent) => {
        if (e.key === 'Enter' && e.shiftKey) {
          e.stopPropagation();
          actions.findNext(-1);
        }
      }}
    >
      <span class="pdf-find-input">
        <TextField
          id="pdf-find-input"
          label="Find in PDF"
          placeholder="Find"
          value={f.query}
          onInput={(value) => actions.find(value, f.matchCase)}
          onSubmit={() => actions.findNext(1)}
          onCancel={actions.closeFind}
        />
      </span>
      <IconButton
        icon="case-sensitive"
        label="Match case"
        pressed={f.matchCase}
        onClick={() => actions.find(f.query, !f.matchCase)}
      />
      <span class="acadus-muted pdf-find-count" role="status" aria-live="polite">
        {status}
      </span>
      <IconButton
        icon="arrow-up"
        label="Previous match"
        title="Previous match (Shift+Enter)"
        onClick={() => actions.findNext(-1)}
      />
      <IconButton
        icon="arrow-down"
        label="Next match"
        title="Next match (Enter)"
        onClick={() => actions.findNext(1)}
      />
      <IconButton
        icon="close"
        label="Close find"
        title="Close (Escape)"
        onClick={actions.closeFind}
      />
    </div>
  );
}

export function Banners({ store, actions }: { store: Store<AppState>; actions: Actions }) {
  const s = useStore(store);
  return (
    <>
      {s.canCompile && s.stale && !s.compileError && (
        <Banner
          tone="warning"
          actions={
            <Button disabled={s.compiling} onClick={actions.compile}>
              {s.compiling ? TEXT.compiling : TEXT.compile}
            </Button>
          }
        >
          {TEXT.stale}
        </Banner>
      )}
      {s.hint && (
        <Banner tone="info" onDismiss={actions.dismissHint}>
          {s.hint}
        </Banner>
      )}
      {s.needsData && !s.status && !s.compileError && (
        <Banner
          tone="warning"
          actions={<Button onClick={actions.openExternal}>Open externally</Button>}
        >
          {s.needsData}
        </Banner>
      )}
    </>
  );
}

/** Cards in place of the pages (MAN-54, MAN-58): the empty state, a load failure, and the compile error with its log. */
export function Overlay({ store, actions }: { store: Store<AppState>; actions: Actions }) {
  const s = useStore(store);
  return (
    <>
      {s.compileError ? (
        <div class="pdf-card">
          <EmptyState
            icon="error"
            title={TEXT.compileFailed}
            actions={
              <>
                <Button disabled={s.compiling} onClick={actions.compile}>
                  {s.compiling ? TEXT.compiling : 'Compile again'}
                </Button>
                <Button secondary onClick={actions.showLog}>
                  Show log
                </Button>
              </>
            }
          >
            {s.compileError.summary}
          </EmptyState>
          <pre tabIndex={0} aria-label="Compile log">
            {s.compileError.log}
          </pre>
        </div>
      ) : s.status ? (
        <div class="pdf-card">
          <EmptyState
            icon={s.status.kind === 'error' ? 'error' : 'file-pdf'}
            title={s.status.text}
            actions={
              s.canCompile && s.status.text === TEXT.noPdf ? (
                <Button disabled={s.compiling} onClick={actions.compile}>
                  {s.compiling ? TEXT.compiling : TEXT.compile}
                </Button>
              ) : undefined
            }
          />
          {s.status.log && (
            <pre tabIndex={0} aria-label="Details">
              {s.status.log}
            </pre>
          )}
        </div>
      ) : null}
      {s.toast && (
        <div class="acadus-toast" role="status" aria-live="polite">
          {s.toast}
        </div>
      )}
    </>
  );
}
