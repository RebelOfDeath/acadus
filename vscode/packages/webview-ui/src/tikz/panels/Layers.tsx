import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Editor } from '../editor';
import { visibleRange, scrollToReveal } from '../../kit/virtual';
import { useEditorState } from './engine';
import { type Layer, dropAction, findLayer, layerTree } from './tree';

export const LAYER_ROW_HEIGHT = 24;

interface Flat {
  layer: Layer;
  level: number;
  parent: string | undefined;
}

function flatten(
  layers: readonly Layer[],
  closed: ReadonlySet<string>,
  level = 1,
  parent?: string,
): Flat[] {
  return layers.flatMap((layer) => [
    { layer, level, parent },
    ...(closed.has(layer.id) ? [] : flatten(layer.children, closed, level + 1, layer.id)),
  ]);
}

const ICONS: Record<Layer['kind'], string> = {
  node: 'symbol-field',
  arrow: 'arrow-right',
  line: 'dash',
  shape: 'primitive-square',
  image: 'file-media',
  group: 'folder',
  repeat: 'sync',
  point: 'circle-small',
};

/**
 * The elements in drawing order, the last one on top. Up and Down select (with Shift they extend), Left and Right fold
 * groups, Alt with Up or Down changes the order, Ctrl or Command with G groups and with Shift ungroups.
 */
export function Layers({ editor }: { editor: Editor }) {
  const state = useEditorState(editor);
  const { snapshot, selection } = state;
  const layers = useMemo(() => (snapshot ? layerTree(snapshot) : []), [snapshot]);
  // Groups and lines with labels are open until closed. Ids are positional, so this is only a view preference.
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const flat = useMemo(() => flatten(layers, closed), [layers, closed]);
  const [cursor, setCursor] = useState<string>();
  const [drop, setDrop] = useState<{ id: string; place: 'before' | 'after' }>();
  const dragged = useRef<string | undefined>(undefined);
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 0 });

  const active =
    cursor !== undefined && selection.includes(cursor) ? cursor : (selection.at(-1) ?? undefined);
  const index = flat.findIndex((item) => item.layer.id === active);

  useEffect(() => {
    const element = scroller.current;
    if (!element || index < 0) return;
    const top = scrollToReveal({
      index,
      rowHeight: LAYER_ROW_HEIGHT,
      scrollTop: element.scrollTop,
      viewportHeight: element.clientHeight,
    });
    if (top !== undefined && element.clientHeight > 0) element.scrollTop = top;
  }, [index]);

  const range = visibleRange({
    count: flat.length,
    rowHeight: LAYER_ROW_HEIGHT,
    scrollTop: view.top,
    viewportHeight: view.height,
  });

  const fold = (id: string, shut: boolean) => {
    const next = new Set(closed);
    if (shut) next.add(id);
    else next.delete(id);
    setClosed(next);
  };

  const go = (item: Flat | undefined, extend: boolean) => {
    if (!item) return;
    setCursor(item.layer.id);
    editor.select([item.layer.id], extend ? 'add' : 'replace');
  };

  const reorder = (up: boolean) => {
    if (!active) return;
    const found = findLayer(layers, active);
    if (!found?.layer.movable) return;
    void editor.run(
      {
        kind: 'reorderElements',
        elementIds: [...selection],
        direction: up ? 'sendBackward' : 'bringForward',
      },
      up ? 'Send backward' : 'Bring forward',
    );
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const current = flat[index];
    const command = event.metaKey || event.ctrlKey;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const up = event.key === 'ArrowUp';
      if (event.altKey) reorder(up);
      else go(flat[index < 0 ? 0 : index + (up ? -1 : 1)], event.shiftKey);
    } else if (event.key === 'Home' || event.key === 'End') {
      go(flat[event.key === 'Home' ? 0 : flat.length - 1], event.shiftKey);
    } else if (event.key === 'ArrowRight' && current?.layer.children.length) {
      if (closed.has(current.layer.id)) fold(current.layer.id, false);
      else go(flat[index + 1], false);
    } else if (event.key === 'ArrowLeft' && current) {
      if (current.layer.children.length && !closed.has(current.layer.id)) {
        fold(current.layer.id, true);
      } else
        go(
          flat.find((item) => item.layer.id === current.parent),
          false,
        );
    } else if (command && event.key.toLowerCase() === 'g' && selection.length > 0) {
      void editor.run(
        {
          kind: event.shiftKey ? 'ungroupElements' : 'groupElements',
          elementIds: [...selection],
        },
        event.shiftKey ? 'Ungroup' : 'Group',
      );
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div
      ref={scroller}
      class="tikz-layers"
      role="tree"
      aria-label="Layers"
      aria-multiselectable="true"
      aria-activedescendant={index >= 0 ? `tikz-layer-${flat[index]!.layer.id}` : undefined}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onScroll={(event) =>
        setView({
          top: event.currentTarget.scrollTop,
          height: event.currentTarget.clientHeight,
        })
      }
    >
      {flat.length === 0 ? <p class="tikz-fact">The picture is empty.</p> : null}
      <div style={{ height: `${flat.length * LAYER_ROW_HEIGHT}px`, position: 'relative' }}>
        {flat.slice(range.start, range.end).map(({ layer, level }, offset) => {
          const row = range.start + offset;
          const open = !closed.has(layer.id);
          return (
            <div
              key={layer.id}
              id={`tikz-layer-${layer.id}`}
              role="treeitem"
              aria-level={level}
              aria-posinset={row + 1}
              aria-setsize={flat.length}
              aria-selected={selection.includes(layer.id)}
              aria-expanded={layer.children.length ? open : undefined}
              class={
                drop?.id === layer.id ? `tikz-layer tikz-layer--drop-${drop.place}` : 'tikz-layer'
              }
              style={{
                top: `${row * LAYER_ROW_HEIGHT}px`,
                paddingLeft: `${(level - 1) * 12 + 4}px`,
              }}
              title={layer.detail ? `${layer.name} (${layer.detail})` : layer.name}
              draggable={layer.movable}
              onClick={(event) => {
                setCursor(layer.id);
                const toggle = event.metaKey || event.ctrlKey || event.shiftKey;
                editor.select([layer.id], toggle ? 'toggle' : 'replace');
                scroller.current?.focus({ preventScroll: true });
              }}
              onDragStart={(event) => {
                dragged.current = layer.id;
                event.dataTransfer?.setData('text/plain', layer.name);
              }}
              onDragEnd={() => {
                dragged.current = undefined;
                setDrop(undefined);
              }}
              onDragOver={(event) => {
                if (!dragged.current) return;
                const box = event.currentTarget.getBoundingClientRect();
                const place = event.clientY < box.top + box.height / 2 ? 'before' : 'after';
                if (!dropAction(layers, dragged.current, layer.id, place)) {
                  setDrop(undefined);
                  return;
                }
                event.preventDefault();
                setDrop({ id: layer.id, place });
              }}
              onDrop={(event) => {
                event.preventDefault();
                const action =
                  dragged.current && drop
                    ? dropAction(layers, dragged.current, drop.id, drop.place)
                    : undefined;
                dragged.current = undefined;
                setDrop(undefined);
                if (action) void editor.run(action, 'Change the drawing order');
              }}
            >
              <span
                class={
                  layer.children.length
                    ? `tikz-layer__fold codicon codicon-chevron-${open ? 'down' : 'right'}`
                    : 'tikz-layer__fold'
                }
                aria-hidden="true"
                onClick={(event) => {
                  if (!layer.children.length) return;
                  event.stopPropagation();
                  fold(layer.id, open);
                }}
              />
              <span class={`codicon codicon-${ICONS[layer.kind]}`} aria-hidden="true" />
              <span class="tikz-layer__name">{layer.name}</span>
              {layer.detail ? <span class="tikz-layer__detail">{layer.detail}</span> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
