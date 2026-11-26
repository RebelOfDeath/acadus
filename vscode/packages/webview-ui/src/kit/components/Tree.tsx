import type { ComponentChildren } from 'preact';
import { useMemo, useRef } from 'preact/hooks';
import { Icon } from './Icon';
import { contextAttribute } from './Table';

export interface TreeNode {
  readonly id: string;
  readonly label: ComponentChildren;
  /** Plain text for screen readers and the tooltip. */
  readonly text: string;
  readonly icon?: string;
  readonly children?: readonly TreeNode[];
  /** Data for the editor's context menu, as in `Table`. */
  readonly context?: Record<string, unknown>;
}

interface Flat {
  readonly node: TreeNode;
  readonly level: number;
  readonly parent: string | undefined;
  readonly setSize: number;
  readonly position: number;
}

function flatten(
  nodes: readonly TreeNode[],
  expanded: ReadonlySet<string>,
  level = 1,
  parent?: string,
): Flat[] {
  return nodes.flatMap((node, index) => {
    const here: Flat = { node, level, parent, setSize: nodes.length, position: index + 1 };
    const open = node.children && node.children.length > 0 && expanded.has(node.id);
    return open ? [here, ...flatten(node.children ?? [], expanded, level + 1, node.id)] : [here];
  });
}

/**
 * A tree with the keyboard of the editor's own trees: Up and Down move, Right opens or enters, Left closes or
 * goes to the parent, Home and End jump, Enter activates. One Tab stop; `aria-activedescendant` names the
 * focused item.
 */
export function Tree(props: {
  label: string;
  nodes: readonly TreeNode[];
  expanded: ReadonlySet<string>;
  onExpandedChange(expanded: ReadonlySet<string>): void;
  selected: string | undefined;
  onSelect(id: string): void;
  onActivate?(node: TreeNode): void;
}) {
  const { nodes, expanded, selected } = props;
  const flat = useMemo(() => flatten(nodes, expanded), [nodes, expanded]);
  const root = useRef<HTMLDivElement>(null);
  // A click selects its own item and then focuses the tree; that focus must not select the first item.
  const clicking = useRef(false);
  const index = flat.findIndex((item) => item.node.id === selected);

  const toggle = (id: string, open: boolean) => {
    const next = new Set(expanded);
    if (open) next.add(id);
    else next.delete(id);
    props.onExpandedChange(next);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const current = flat[index];
    const go = (target: Flat | undefined) => {
      if (target) props.onSelect(target.node.id);
    };
    switch (event.key) {
      case 'ArrowDown':
        go(flat[Math.min(flat.length - 1, index + 1)]);
        break;
      case 'ArrowUp':
        go(flat[Math.max(0, index - 1)]);
        break;
      case 'Home':
        go(flat[0]);
        break;
      case 'End':
        go(flat[flat.length - 1]);
        break;
      case 'ArrowRight':
        if (!current?.node.children?.length) return;
        if (!expanded.has(current.node.id)) toggle(current.node.id, true);
        else go(flat[index + 1]);
        break;
      case 'ArrowLeft':
        if (!current) return;
        if (current.node.children?.length && expanded.has(current.node.id))
          toggle(current.node.id, false);
        else go(flat.find((item) => item.node.id === current.parent));
        break;
      case 'Enter':
      case ' ':
        if (!current) return;
        props.onActivate?.(current.node);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  return (
    <div
      ref={root}
      class="acadus-tree"
      role="tree"
      aria-label={props.label}
      aria-activedescendant={index >= 0 ? `tree-${flat[index]?.node.id}` : undefined}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onFocus={(event) => {
        // Focus from the keyboard lands on the selected item, or the first.
        if (
          !clicking.current &&
          event.target === event.currentTarget &&
          selected === undefined &&
          flat[0]
        ) {
          props.onSelect(flat[0].node.id);
        }
      }}
    >
      {flat.map((item) => {
        const hasChildren = (item.node.children?.length ?? 0) > 0;
        const open = expanded.has(item.node.id);
        return (
          <div
            key={item.node.id}
            id={`tree-${item.node.id}`}
            role="treeitem"
            class="acadus-tree__item"
            aria-level={item.level}
            aria-setsize={item.setSize}
            aria-posinset={item.position}
            aria-expanded={hasChildren ? open : undefined}
            aria-selected={item.node.id === selected}
            title={item.node.text}
            style={{ paddingLeft: `${(item.level - 1) * 12 + 2}px` }}
            data-vscode-context={contextAttribute(item.node.context)}
            onMouseDown={() => {
              props.onSelect(item.node.id);
              clicking.current = true;
              root.current?.focus({ preventScroll: true });
              clicking.current = false;
            }}
            onDblClick={() => props.onActivate?.(item.node)}
          >
            <span
              class="acadus-tree__twistie"
              onClick={(event) => {
                if (!hasChildren) return;
                event.stopPropagation();
                toggle(item.node.id, !open);
              }}
            >
              {hasChildren ? <Icon name={open ? 'chevron-down' : 'chevron-right'} /> : null}
            </span>
            {item.node.icon ? <Icon name={item.node.icon} /> : null}
            <span class="acadus-tree__label">{item.node.label}</span>
          </div>
        );
      })}
    </div>
  );
}
