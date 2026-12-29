import { useState } from 'preact/hooks';
import * as commands from '../commands';
import type { Dialog, Store } from '../store';
import { DialogBox } from '../shell/Dialog';
import { Glyph } from '../shell/icons';
import { LayoutPicture } from './LayoutPicture';

interface Common {
  store: Store;
  onClose: () => void;
}

export function LayoutDialog({ store, onClose }: Common) {
  return (
    <DialogBox title="New slide" onClose={onClose}>
      <div class="sl-layouts" role="group" aria-label="Layouts">
        {commands.layouts().map((layout, i) => (
          <button
            key={layout.id}
            type="button"
            class="sl-card sl-card--layout"
            {...(i === 1 ? { 'data-first': true } : {})}
            onClick={() => {
              onClose();
              commands.newSlide(store, layout.id);
            }}
          >
            <LayoutPicture id={layout.id} />
            <span>{layout.name}</span>
          </button>
        ))}
      </div>
    </DialogBox>
  );
}

const ROWS = 6;
const COLUMNS = 8;

export function TableDialog({ store, onClose }: Common) {
  const [size, setSize] = useState({ rows: 3, columns: 3 });
  const [header, setHeader] = useState(true);
  const insert = (rows: number, columns: number) => {
    onClose();
    commands.insertTable(store, rows, columns, header);
  };
  return (
    <DialogBox
      title="Insert a table"
      onClose={onClose}
      footer={
        <>
          <button type="button" class="tz-text-button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            class="tz-text-button sl-primary"
            onClick={() => insert(size.rows, size.columns)}
          >
            Insert
          </button>
        </>
      }
    >
      <div
        class="sl-grid-picker"
        role="application"
        aria-label={`${size.rows} rows and ${size.columns} columns. Arrow keys change the size, Enter inserts.`}
        tabIndex={0}
        data-first
        onKeyDown={(event) => {
          const change = {
            ArrowUp: [-1, 0],
            ArrowDown: [1, 0],
            ArrowLeft: [0, -1],
            ArrowRight: [0, 1],
          }[event.key];
          if (event.key === 'Enter') insert(size.rows, size.columns);
          if (!change) return;
          event.preventDefault();
          setSize({
            rows: Math.max(1, Math.min(ROWS, size.rows + change[0]!)),
            columns: Math.max(1, Math.min(COLUMNS, size.columns + change[1]!)),
          });
        }}
      >
        {Array.from({ length: ROWS * COLUMNS }, (_, i) => {
          const row = Math.floor(i / COLUMNS) + 1;
          const column = (i % COLUMNS) + 1;
          return (
            <span
              key={i}
              data-on={row <= size.rows && column <= size.columns}
              data-head={header && row === 1}
              onPointerEnter={() => setSize({ rows: row, columns: column })}
              onClick={() => insert(row, column)}
            />
          );
        })}
      </div>
      <p>
        {size.rows} {size.rows === 1 ? 'row' : 'rows'}, {size.columns}{' '}
        {size.columns === 1 ? 'column' : 'columns'}
      </p>
      <label class="sl-check">
        <input
          type="checkbox"
          checked={header}
          onChange={(event) => setHeader(event.currentTarget.checked)}
        />
        First row is a header
      </label>
    </DialogBox>
  );
}

export function CodeDialog({ store, onClose, id }: Common & { id?: string }) {
  const element = store.element(id);
  const [parts] = useState(() => {
    const source = element
      ? store.source.slice(element.innerRange.from, element.innerRange.to)
      : '';
    const match =
      /^(\\begin\{[^}]*\}(?:\[[^\]]*\])?(?:\{[^}]*\})?)[ \t]*\n?([\s\S]*?)\n?[ \t]*(\\end\{[^}]*\})$/.exec(
        source,
      );
    return match ? { open: match[1]!, code: match[2]!, close: match[3]! } : undefined;
  });
  const [code, setCode] = useState(parts?.code ?? '');
  const save = () => {
    onClose();
    if (code.trim() === '') return;
    if (id && parts)
      commands.replaceInner(store, id, `${parts.open}\n${code}\n${parts.close}`, 'Edit code');
    else
      commands.insertSource(
        store,
        'code',
        `\\begin{verbatim}\n${code}\n\\end{verbatim}`,
        'Insert code',
      );
  };
  const unknown = !!element && !parts;
  return (
    <DialogBox
      title={element ? 'Edit the code' : 'Insert code'}
      onClose={onClose}
      footer={
        <>
          <button type="button" class="tz-text-button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" class="tz-text-button sl-primary" disabled={unknown} onClick={save}>
            {element ? 'Save' : 'Insert'}
          </button>
        </>
      }
    >
      {unknown ? (
        <p>
          This code is in a file of its own. Change it there, or change the command in the source.
        </p>
      ) : (
        <textarea
          data-first
          class="tikz-input sl-code"
          rows={12}
          aria-label="Code"
          spellcheck={false}
          value={code}
          onInput={(event) => setCode(event.currentTarget.value)}
        />
      )}
    </DialogBox>
  );
}

export function LatexDialog({
  onClose,
  source,
  save,
}: Common & { source: string; save: (source: string) => void }) {
  const [text, setText] = useState(source);
  const done = () => {
    onClose();
    if (text !== source) save(text);
  };
  return (
    <DialogBox
      title="LaTeX in this text"
      onClose={onClose}
      footer={
        <>
          <button type="button" class="tz-text-button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" class="tz-text-button sl-primary" onClick={done}>
            Save
          </button>
        </>
      }
    >
      <textarea
        data-first
        class="tikz-input sl-code"
        rows={4}
        aria-label="LaTeX"
        spellcheck={false}
        value={text}
        onInput={(event) => setText(event.currentTarget.value)}
      />
    </DialogBox>
  );
}

export function LinkDialog({
  onClose,
  url,
  save,
}: Common & { url: string; save: (url: string) => void }) {
  const [text, setText] = useState(url);
  const done = (value: string) => {
    onClose();
    if (value !== url) save(value);
  };
  return (
    <DialogBox
      title="Link"
      onClose={onClose}
      footer={
        <>
          {url ? (
            <button type="button" class="tz-text-button" onClick={() => done('')}>
              Remove link
            </button>
          ) : null}
          <button type="button" class="tz-text-button sl-primary" onClick={() => done(text.trim())}>
            Save
          </button>
        </>
      }
    >
      <input
        data-first
        type="url"
        class="tikz-input"
        aria-label="Address"
        placeholder="https://"
        value={text}
        onInput={(event) => setText(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') done(text.trim());
        }}
      />
      <p class="acadus-muted">The link is on the selected text.</p>
    </DialogBox>
  );
}

export function SectionDialog({
  onClose,
  dialog,
}: Common & { dialog: Extract<Dialog, { kind: 'section' }> }) {
  const [title, setTitle] = useState(dialog.title);
  const save = () => {
    if (title.trim() === '') return;
    onClose();
    if (title !== dialog.title) dialog.save(title.trim());
  };
  return (
    <DialogBox
      title={dialog.remove ? 'Section' : 'New section'}
      onClose={onClose}
      footer={
        <>
          {dialog.remove ? (
            <button
              type="button"
              class="tz-text-button"
              onClick={() => {
                onClose();
                dialog.remove?.();
              }}
            >
              Remove section
            </button>
          ) : null}
          <button
            type="button"
            class="tz-text-button sl-primary"
            disabled={title.trim() === ''}
            onClick={save}
          >
            Save
          </button>
        </>
      }
    >
      <input
        data-first
        type="text"
        class="tikz-input"
        aria-label="Title of the section"
        placeholder="Title"
        value={title}
        onInput={(event) => setTitle(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') save();
        }}
      />
      <p class="acadus-muted">
        {dialog.remove
          ? 'Removing a section keeps its slides.'
          : 'The section starts at the slide that is on the canvas.'}
      </p>
    </DialogBox>
  );
}

export function ValueDialog({ store, onClose, choose }: Common & { choose: (id: string) => void }) {
  const [filter, setFilter] = useState('');
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const all = [...store.state.values.values()];
  const values = all.filter((value) =>
    words.every((word) => `${value.id} ${value.description ?? ''}`.toLowerCase().includes(word)),
  );
  return (
    <DialogBox title="Insert a value" onClose={onClose}>
      {all.length === 0 ? (
        <p>
          This project has no generated values yet. A value comes from a script of the project and
          changes here when the script runs again.
        </p>
      ) : (
        <>
          <input
            data-first
            type="search"
            class="tikz-input"
            aria-label="Search the values"
            placeholder="Search"
            value={filter}
            onInput={(event) => setFilter(event.currentTarget.value)}
          />
          <ul class="sl-values">
            {values.slice(0, 200).map((value) => (
              <li key={value.id}>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    choose(value.id);
                  }}
                >
                  <span class="sl-values__id">
                    {value.id}
                    {value.description ? (
                      <span class="acadus-muted">{value.description}</span>
                    ) : null}
                  </span>
                  <span class="sl-values__value">{value.value}</span>
                  {value.stale ? (
                    <span
                      class="sl-values__stale"
                      title="Its script or inputs changed since the last run."
                    >
                      <Glyph name="warning" /> Out of date
                    </span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
          {values.length === 0 ? <p class="acadus-muted">Nothing matches.</p> : null}
        </>
      )}
    </DialogBox>
  );
}
