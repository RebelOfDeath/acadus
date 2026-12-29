import { useEffect, useId, useRef, useState } from 'preact/hooks';
import type { Store } from '../store';

/** A line or a few lines of text that is written when the person leaves the field, or with Enter. */
export function TextInput(props: {
  store: Store;
  label: string;
  value: string;
  placeholder?: string;
  rows?: number;
  /** Shows the label only to screen readers. */
  bare?: boolean;
  /** LaTeX, shown in the font of the source editor. */
  code?: boolean;
  /** Writes after a pause too, for longer texts. */
  live?: boolean;
  onCommit: (value: string) => void;
}) {
  const id = useId();
  const { store, value } = props;
  const [draft, setDraft] = useState<string>();
  const latest = useRef({ draft, value, commit: props.onCommit });
  latest.current = { draft, value, commit: props.onCommit };
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const write = useRef(() => {
    clearTimeout(timer.current);
    const { draft: text, value: before, commit } = latest.current;
    if (text === undefined) return;
    latest.current.draft = undefined;
    if (text !== before) commit(text);
  });
  useEffect(() => {
    const flush = write.current;
    store.pending.add(flush);
    return () => {
      flush();
      store.pending.delete(flush);
    };
  }, [store]);
  // What was typed stays until the document has it.
  useEffect(() => {
    if (latest.current.draft === undefined || draft === value) setDraft(undefined);
  }, [value]);
  const common = {
    id,
    class: props.code ? 'tikz-input sl-input sl-input--code' : 'tikz-input sl-input',
    value: draft ?? value,
    placeholder: props.placeholder ?? '',
    spellcheck: !props.code,
    onInput: (event: { currentTarget: { value: string } }) => {
      setDraft(event.currentTarget.value);
      latest.current.draft = event.currentTarget.value;
      clearTimeout(timer.current);
      if (props.live) timer.current = setTimeout(write.current, 700);
    },
    onBlur: () => write.current(),
    onKeyDown: (event: KeyboardEvent) => {
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === 'Enter' && (!props.rows || event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        write.current();
      } else if (event.key === 'Escape') {
        clearTimeout(timer.current);
        latest.current.draft = undefined;
        setDraft(undefined);
        (event.currentTarget as HTMLElement).blur();
      }
    },
  };
  return (
    <div class="sl-text-row">
      <label for={id} class={props.bare ? 'acadus-visually-hidden' : 'tikz-row__label'}>
        {props.label}
      </label>
      {props.rows ? <textarea {...common} rows={props.rows} /> : <input type="text" {...common} />}
    </div>
  );
}
