import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Glyph, type IconName, ToolButton } from './icons';

export interface MenuEntry {
  label: string;
  icon?: IconName;
  shortcut?: string;
  disabled?: boolean;
  checked?: boolean;
  run: () => void;
}

export const MOD = /Mac/.test(globalThis.navigator?.platform ?? '') ? 'Cmd' : 'Ctrl';

/** A menu at a place of the window. Arrow keys move, Escape closes and gives the focus back. */
export function Menu(props: {
  label: string;
  at: { x: number; y: number };
  entries: readonly (MenuEntry | null)[];
  onClose: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState(props.at);
  const { onClose } = props;

  useLayoutEffect(() => {
    const element = root.current!;
    const box = element.getBoundingClientRect();
    setPlace({
      x: Math.max(4, Math.min(props.at.x, window.innerWidth - box.width - 4)),
      y: Math.max(4, Math.min(props.at.y, window.innerHeight - box.height - 4)),
    });
    const before = document.activeElement as HTMLElement | null;
    element.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    return () => {
      if (!element.contains(document.activeElement) && document.activeElement !== document.body)
        return;
      before?.focus?.({ preventScroll: true });
    };
  }, [props.at]);

  useEffect(() => {
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) onClose();
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  return (
    <div
      ref={root}
      class="tz-menu"
      role="menu"
      aria-label={props.label}
      style={{ left: `${place.x}px`, top: `${place.y}px` }}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape' || event.key === 'Tab') {
          event.preventDefault();
          onClose();
          return;
        }
        const items = [...root.current!.querySelectorAll<HTMLElement>('button:not(:disabled)')];
        const at = items.indexOf(document.activeElement as HTMLElement);
        const to = {
          ArrowDown: (at + 1) % items.length,
          ArrowUp: (at - 1 + items.length) % items.length,
          Home: 0,
          End: items.length - 1,
        }[event.key];
        if (to === undefined) return;
        event.preventDefault();
        items[to]?.focus();
      }}
    >
      {props.entries.map((entry, i) =>
        entry ? (
          <button
            key={entry.label}
            type="button"
            role={entry.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={entry.checked}
            tabIndex={-1}
            disabled={entry.disabled}
            onClick={() => {
              onClose();
              entry.run();
            }}
          >
            <span class="sl-menu__label">
              {entry.icon ? <Glyph name={entry.icon} /> : null}
              {entry.label}
            </span>
            {entry.shortcut ? <span class="tz-menu__key">{entry.shortcut}</span> : null}
          </button>
        ) : (
          <div key={i} role="separator" />
        ),
      )}
    </div>
  );
}

export function MenuButton(props: {
  icon: IconName;
  label: string;
  text?: string;
  disabled?: boolean;
  entries: () => readonly (MenuEntry | null)[];
}) {
  const [at, setAt] = useState<{ x: number; y: number }>();
  const close = useRef(() => setAt(undefined));
  return (
    <>
      <ToolButton
        icon={props.icon}
        label={props.label}
        {...(props.text ? { text: props.text } : {})}
        disabled={props.disabled ?? false}
        menu
        expanded={!!at}
        onClick={(event) => {
          const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
          setAt(at ? undefined : { x: box.left, y: box.bottom + 2 });
        }}
      />
      {at ? (
        <Menu label={props.label} at={at} entries={props.entries()} onClose={close.current} />
      ) : null}
    </>
  );
}
