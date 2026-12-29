import { useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import type { CanvasController } from '../canvas/controller';
import { backgroundAt } from '../canvas/cutout';
import * as commands from '../commands';
import { resolveColor } from '../engine';
import { CM_PER_PT } from '../model/units';
import type { EditingText, Store } from '../store';
import type { Atom } from './inline';
import { sameDoc } from './doc';
import type { LookContext } from './dom';
import { RichText, type TextField } from './RichText';
import { cellsOf, isEmptyDoc, placeOf, targetOf } from './target';

const family = (tex: string | undefined): string =>
  /tt|mono/i.test(tex ?? '')
    ? 'var(--sl-mono)'
    : /cmr|lmr|serif|ptm|ppl|bch|times/i.test(tex ?? '') && !/sans/i.test(tex ?? '')
      ? 'var(--sl-serif)'
      : 'var(--sl-sans)';

/** The text field over an element, with the size, color and font that TeX gave its text. */
export function TextEditor(props: {
  store: Store;
  canvas: CanvasController;
  editing: EditingText;
  scale: number;
}) {
  const { store, canvas, editing, scale } = props;
  const text = store.state.text!;
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<TextField | undefined>(undefined);

  // Where and what is fixed when the field opens. A page that TeX draws later does not move the text under the caret.
  const start = useMemo(() => {
    const element = store.element(editing.id);
    const target = targetOf(text, editing);
    const place = placeOf(store.scene(), editing, element);
    const background =
      place && canvas.bitmap && store.scene().view
        ? backgroundAt(canvas.bitmap, place.box, canvas.size.width)
        : undefined;
    return { text, element, target, place, background, id: editing.id };
  }, []);
  const id = useRef(editing.id);
  id.current = editing.id;

  const { values } = store.state;
  const colors = store.scene().view?.colors;
  const look = useMemo<LookContext>(
    () => ({
      values,
      color: (spec) =>
        /^HTML:/.test(spec) ? `#${spec.slice(5)}` : (colors?.[spec] ?? resolveColor(spec)),
      alertColor: colors?.['alert'] ?? '#c00000',
    }),
    [values, colors],
  );

  const { target, place } = start;
  useLayoutEffect(() => {
    if (!target || !place) store.edit(undefined);
  }, []);
  useEffect(() => {
    const finish = () => field.current?.finish(true);
    store.pending.add(finish);
    window.addEventListener('pagehide', finish);
    return () => {
      store.pending.delete(finish);
      window.removeEventListener('pagehide', finish);
      canvas.field = undefined;
      canvas.changed();
    };
  }, []);
  if (!target || !place) return null;

  const first = place.texts[0];
  const sizePt = first?.style.sizePt ?? (editing.id.endsWith('/title') ? 14 : 11);
  const px = sizePt * CM_PER_PT * scale;
  const line = 1.24;
  const top = first ? first.baseline * scale - 0.97 * px : place.box.y * scale;
  const isList = target.doc.lines.some((l) => l.level > 0);
  const left =
    isList || !first ? place.box.x : target.single ? first.x : Math.min(place.box.x, first.x);
  const lineWidth =
    place.tight || !first || isList
      ? place.box.width
      : target.single
        ? place.box.x + place.box.width - left
        : Math.max(place.box.width, first.lineWidth);
  const indent = isList && first ? Math.max(0.35, first.x - place.box.x) * scale : 1.7 * px;
  const wide = Math.min(lineWidth, canvas.size.width - left);
  const align =
    /^\\begin\{(center|flushright)\}/.exec(
      start.element ? text.source.slice(start.element.innerRange.from) : '',
    )?.[1] ?? '';
  const boxTop = Math.min(top, place.box.y * scale);

  const onToken = (own: TextField, at: number, index: number, atom: Atom) => {
    const save = (source: string) => own.replaceToken(at, index, source);
    if (atom.kind === 'value')
      store.setDialog({ kind: 'value', choose: (value) => save(`\\acadusvalue{${value}}`) });
    else if (/^(\$|\\\()/.test(atom.src))
      store.setDialog({ kind: 'formula', token: { source: atom.src, save } });
    else store.setDialog({ kind: 'latex', source: atom.src, save });
  };

  return (
    <div
      ref={root}
      class="sl-field"
      style={{
        left: `${left * scale}px`,
        top: `${boxTop}px`,
        width: `${Math.max(wide * scale, 40)}px`,
        minHeight: `${place.box.height * scale}px`,
        paddingTop: `${top - boxTop}px`,
        background: start.background ?? 'var(--sl-paper)',
        color: first?.style.color ?? '#1a1a1a',
        fontSize: `${px}px`,
        lineHeight: String(line),
        fontFamily: family(first?.style.family),
        fontWeight: first?.style.bold ? 700 : 400,
        fontStyle: first?.style.italic ? 'italic' : 'normal',
        textAlign: align === 'center' ? 'center' : align === 'flushright' ? 'right' : 'left',
        ['--sl-indent' as string]: `${indent}px`,
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onFocusOut={() => {
        // The focus may go to a dialog or a control that changes this text.
        setTimeout(() => {
          const active = document.activeElement;
          if (!root.current || root.current.contains(active) || !document.hasFocus()) return;
          if (active?.closest('dialog, [data-keeps-text], .tz-menu') || store.state.dialog) return;
          field.current?.finish(true);
        });
      }}
    >
      <RichText
        doc={target.doc}
        look={look}
        label={target.label}
        at={editing.at}
        single={target.single}
        lists={target.lists}
        class="sl-text"
        onReady={(own) => {
          field.current = own;
          canvas.field = own;
          canvas.fieldLists = target.lists;
        }}
        onChange={() => canvas.changed()}
        onToken={onToken}
        onTab={
          start.element?.kind === 'table'
            ? (back) => {
                const cells = cellsOf(store.source, start.element!).length;
                const next = Number(editing.part ?? 0) + (back ? -1 : 1);
                const from = id.current;
                if (next >= 0 && next < cells)
                  void store.settled(async () => store.edit({ id: from, part: String(next) }));
              }
            : undefined
        }
        onFinish={(doc, keep) => {
          const changed = keep && !sameDoc(doc, target.doc);
          if (changed && !isEmptyDoc(doc) && root.current) {
            const copy = root.current.cloneNode(true) as HTMLElement;
            for (const node of copy.querySelectorAll('[contenteditable], [role]')) {
              node.removeAttribute('contenteditable');
              node.removeAttribute('role');
            }
            canvas.hold(copy);
          }
          store.edit(undefined);
          canvas.root.focus({ preventScroll: true });
          if (changed)
            void commands.writeText(store, start.id, target, doc, start.text).then((done) => {
              if (!done) canvas.hold(undefined);
            });
          else if (isEmptyDoc(doc) && start.element?.placement)
            void commands.removeElements(store, [start.id]);
        }}
      />
    </div>
  );
}
