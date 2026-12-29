import { useEffect, useRef, useState } from 'preact/hooks';
import * as commands from '../commands';
import type { Store } from '../store';
import { TextInput } from '../panels/fields';
import { pathOf } from '../views';

export function NotesPanel(props: { store: Store }) {
  const { store } = props;
  const { slide } = store;
  if (!slide) return null;
  return (
    <section class="sl-drawer" aria-label="Notes">
      <TextInput
        key={slide.index}
        store={store}
        label="Speaker notes"
        bare
        rows={4}
        live
        placeholder="Notes for this slide. Only you see them while you present."
        value={commands.notesOf(store.source, slide)}
        onCommit={(value) => commands.setNotes(store, value, slide.index)}
      />
    </section>
  );
}

const PAUSE_MS = 500;

/**
 * The LaTeX of what is selected. What is typed goes to the document after a pause. A change from elsewhere shows at
 * once, but never while the person types.
 */
export function SourcePanel(props: { store: Store }) {
  const { store } = props;
  const { selection } = store.state;
  const { slide } = store;
  const id = selection.length === 1 ? selection[0] : undefined;
  const path = id && pathOf(id);
  const range =
    (id && path !== 'title' && path !== 'subtitle' && store.rangeOf(id)) || slide?.range;
  const written = range ? store.source.slice(range.from, range.to) : '';
  const [text, setText] = useState(written);
  const own = useRef({ dirty: false, sent: undefined as string | undefined, text: written });
  const area = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const what = `${id ?? ''}|${slide?.index}`;
  const shown = useRef(what);
  const seen = useRef(store.state.text);

  const write = useRef(() => {});
  write.current = () => {
    clearTimeout(timer.current);
    if (!own.current.dirty) return;
    own.current.dirty = false;
    own.current.sent = own.current.text;
    const base = seen.current;
    seen.current = undefined;
    commands.replaceSource(store, shown.current, own.current.text, base);
  };

  useEffect(() => {
    const flush = () => write.current();
    store.pending.add(flush);
    return () => {
      flush();
      store.pending.delete(flush);
    };
  }, [store]);

  useEffect(() => {
    const moved = shown.current !== what;
    if (own.current.dirty && !moved) return;
    shown.current = what;
    if (written === own.current.text) return;
    // What was typed since the last write is newer than what came back.
    if (!moved && own.current.sent !== undefined && written === own.current.sent) return;
    own.current = { dirty: false, sent: undefined, text: written };
    const field = area.current;
    const at = field && document.activeElement === field ? field.selectionStart : undefined;
    setText(written);
    if (at !== undefined)
      requestAnimationFrame(() =>
        field!.setSelectionRange(Math.min(at, written.length), Math.min(at, written.length)),
      );
  }, [written, what]);

  return (
    <section class="sl-drawer" aria-label="Source">
      <div class="sl-drawer__head">
        <span class="acadus-muted">
          {id && path !== 'title' ? 'LaTeX of the selected element' : 'LaTeX of the slide'}
        </span>
        <button type="button" class="acadus-link" onClick={() => store.openSource(range)}>
          Show in the editor
        </button>
      </div>
      <textarea
        ref={area}
        class="tikz-input sl-source"
        aria-label="LaTeX source"
        spellcheck={false}
        readOnly={!store.editable}
        value={text}
        onInput={(event) => {
          if (!own.current.dirty) seen.current = store.state.text;
          own.current = { ...own.current, dirty: true, text: event.currentTarget.value };
          setText(event.currentTarget.value);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => write.current(), PAUSE_MS);
        }}
        onBlur={() => write.current()}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Escape') area.current?.blur();
        }}
      />
    </section>
  );
}

export const DrawerContent = (props: { store: Store; drawer: 'notes' | 'source' }) =>
  props.drawer === 'notes' ? (
    <NotesPanel store={props.store} />
  ) : (
    <SourcePanel store={props.store} />
  );
