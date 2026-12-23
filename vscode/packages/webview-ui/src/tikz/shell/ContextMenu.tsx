import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { CanvasController } from '../canvas/controller';
import * as commands from '../commands';
import type { Store } from '../store';

interface Entry {
  label: string;
  shortcut?: string;
  run(): void;
  disabled?: boolean;
}

const MOD = /Mac/.test(globalThis.navigator?.platform ?? '') ? 'Cmd' : 'Ctrl';

function entries(store: Store, canvas: CanvasController): (Entry | null)[] {
  const ids = store.state.selection;
  const locked = !store.state.open?.editable;
  const none = ids.length === 0 || locked;
  const scope = ids.some((id) => store.index?.items.get(id)?.kind === 'scope');
  const text = ids.length === 1 && !!store.index?.nodeText(ids[0]!) && !locked;
  const copyNow = (value: string) =>
    void navigator.clipboard?.writeText(value).catch(() => undefined);
  const paste: Entry = {
    label: 'Paste',
    shortcut: `${MOD} V`,
    run: () => void commands.pasteFromClipboard(store),
    disabled: locked,
  };
  if (ids.length === 0) {
    return [
      paste,
      { label: 'Insert image', run: () => void store.pickImages(), disabled: locked },
      null,
      { label: 'Select all', shortcut: `${MOD} A`, run: () => commands.selectAll(store, canvas) },
      { label: 'Fit picture', shortcut: 'Shift 1', run: () => canvas.fit() },
    ];
  }
  return [
    ...(text
      ? [{ label: 'Edit text', shortcut: 'Enter', run: () => canvas.editText(ids[0]) }]
      : []),
    {
      label: 'Cut',
      shortcut: `${MOD} X`,
      run: () => copyNow(commands.cut(store, canvas)),
      disabled: none,
    },
    { label: 'Copy', shortcut: `${MOD} C`, run: () => copyNow(commands.copy(store)) },
    paste,
    {
      label: 'Duplicate',
      shortcut: `${MOD} D`,
      run: () => commands.duplicate(store),
      disabled: none,
    },
    { label: 'Delete', shortcut: 'Del', run: () => commands.remove(store, canvas), disabled: none },
    null,
    { label: 'Group', shortcut: `${MOD} G`, run: () => commands.group(store), disabled: none },
    {
      label: 'Ungroup',
      shortcut: `${MOD} Shift G`,
      run: () => commands.ungroup(store),
      disabled: none || !scope,
    },
    null,
    {
      label: 'Bring to front',
      shortcut: `${MOD} Shift ]`,
      run: () => commands.reorder(store, 'bringToFront'),
      disabled: none,
    },
    {
      label: 'Bring forward',
      shortcut: `${MOD} ]`,
      run: () => commands.reorder(store, 'bringForward'),
      disabled: none,
    },
    {
      label: 'Send backward',
      shortcut: `${MOD} [`,
      run: () => commands.reorder(store, 'sendBackward'),
      disabled: none,
    },
    {
      label: 'Send to back',
      shortcut: `${MOD} Shift [`,
      run: () => commands.reorder(store, 'sendToBack'),
      disabled: none,
    },
    null,
    { label: 'Show in source', run: () => store.openSource() },
  ];
}

export function ContextMenu(props: {
  store: Store;
  canvas: CanvasController;
  at: { x: number; y: number };
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState(props.at);
  useLayoutEffect(() => {
    const menu = ref.current!;
    setPlace({
      x: Math.max(4, Math.min(props.at.x, window.innerWidth - menu.offsetWidth - 4)),
      y: Math.max(4, Math.min(props.at.y, window.innerHeight - menu.offsetHeight - 4)),
    });
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [props.at]);
  useEffect(() => {
    const outside = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) props.onClose();
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('blur', props.onClose);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('blur', props.onClose);
    };
  }, [props.onClose]);

  const close = () => {
    props.onClose();
    props.canvas.root.focus();
  };

  return (
    <div
      ref={ref}
      class="tz-menu"
      role="menu"
      style={{ left: `${place.x}px`, top: `${place.y}px` }}
      onKeyDown={(event) => {
        const items = [
          ...ref.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
        ];
        const at = items.indexOf(document.activeElement as HTMLButtonElement);
        if (event.key === 'ArrowDown') items[(at + 1) % items.length]?.focus();
        else if (event.key === 'ArrowUp') items[(at - 1 + items.length) % items.length]?.focus();
        else if (event.key === 'Escape' || event.key === 'Tab') close();
        else return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {entries(props.store, props.canvas).map((entry) =>
        entry ? (
          <button
            type="button"
            role="menuitem"
            disabled={entry.disabled}
            onClick={() => {
              close();
              entry.run();
            }}
          >
            <span>{entry.label}</span>
            {entry.shortcut ? <span class="tz-menu__key">{entry.shortcut}</span> : null}
          </button>
        ) : (
          <div role="separator" />
        ),
      )}
    </div>
  );
}
