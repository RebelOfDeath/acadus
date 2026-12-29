import { useState } from 'preact/hooks';
import * as commands from '../commands';
import { COMPONENTS, searchComponents } from '../engine';
import type { Store } from '../store';
import { DialogBox } from '../shell/Dialog';
import previews from './components.png';

/** `scripts/component-previews.mjs` draws the pictures into one file, in the order of the catalog. */
const PER_ROW = 6;
const ROWS = Math.ceil(COMPONENTS.length / PER_ROW);

function Preview(props: { id: string }) {
  const index = COMPONENTS.findIndex(({ id }) => id === props.id);
  const [x, y] = [index % PER_ROW, Math.floor(index / PER_ROW)];
  return (
    <span
      class="sl-component__picture"
      aria-hidden="true"
      style={{
        backgroundImage: `url("${previews}")`,
        backgroundSize: `${PER_ROW * 100}% ${ROWS * 100}%`,
        backgroundPosition: `${(100 * x) / (PER_ROW - 1)}% ${(100 * y) / (ROWS - 1)}%`,
      }}
    />
  );
}

/** Where the last component went, for the life of the page. */
let onNewSlide = false;

/** The ready-made parts of a talk. */
export function ComponentsDialog(props: { store: Store; onClose: () => void }) {
  const { store, onClose } = props;
  const [query, setQuery] = useState('');
  const [fresh, setFresh] = useState(onNewSlide);
  const found = searchComponents(query);
  const categories = [...new Set(COMPONENTS.map(({ category }) => category))];
  const insert = (id: string) => {
    onClose();
    void commands.insertComponent(store, id, fresh);
  };
  return (
    <DialogBox
      title="Components"
      wide
      onClose={onClose}
      footer={
        <label class="sl-check">
          <input
            type="checkbox"
            checked={fresh}
            onChange={(event) => {
              onNewSlide = event.currentTarget.checked;
              setFresh(onNewSlide);
            }}
          />
          Put it on a new slide
        </label>
      }
    >
      <input
        type="search"
        class="tz-input sl-components__search"
        data-first
        aria-label="Search components"
        placeholder="Search, for example timeline or results"
        value={query}
        onInput={(event) => setQuery(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && query.trim() !== '' && found[0]) insert(found[0].id);
        }}
      />
      {found.length === 0 ? <p>No component matches.</p> : null}
      {categories.map((category) => {
        const members = found.filter((component) => component.category === category);
        return members.length === 0 ? null : (
          <section key={category}>
            <h3 class="sl-gallery__head">{category}</h3>
            <div class="sl-gallery" role="group" aria-label={category}>
              {members.map(({ id, name, use }) => (
                <button
                  key={id}
                  type="button"
                  class="sl-card"
                  disabled={!store.editable}
                  onClick={() => insert(id)}
                >
                  <Preview id={id} />
                  <strong>{name}</strong>
                  <span class="acadus-muted">{use}</span>
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </DialogBox>
  );
}
