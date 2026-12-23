/** The elements of the open picture as a tree in drawing order, with names a person recognizes. */
import type { EditAction, SessionSnapshot } from '@acadus/tikz-engine';

type Statement = SessionSnapshot['parse']['figure']['body'][number];
type PathStatement = Extract<Statement, { kind: 'Path' }>;
type PathItem = PathStatement['items'][number];
type NodeItem = Extract<PathItem, { kind: 'Node' }>;

export interface Layer {
  id: string;
  name: string;
  /** The node name in the source, when it differs from what `name` shows. */
  detail?: string;
  kind: 'node' | 'arrow' | 'line' | 'shape' | 'image' | 'group' | 'repeat' | 'point';
  children: Layer[];
  /** Statements can be reordered and grouped; a node on a line stays on it. */
  movable: boolean;
}

/** TeX as a short plain label: commands become their names, markup is dropped. */
export function plainText(tex: string): string {
  return tex
    .replace(
      /\\(?:textbf|textit|textsf|texttt|text|mathcal|mathbf|mathrm|boldsymbol|hat|bar|tilde)\b/g,
      '',
    )
    .replace(/\\\\(\[[^\]]*\])?/g, ' ')
    .replace(/\\(times|cdot)\b/g, 'x')
    .replace(
      /\\(?:small|footnotesize|scriptsize|tiny|large|Large|bfseries|sffamily|itshape|vdots|cdots|ldots|dots)\b/g,
      (m) => (m.includes('dots') ? '...' : ''),
    )
    .replace(/\\([A-Za-z]+)/g, '$1')
    .replace(/\\(.)/g, '$1')
    .replace(/[${}~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const short = (text: string) => (text.length > 40 ? `${text.slice(0, 39)}…` : text);

const IMAGE = /\\includegraphics\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/;

function describeNode(node: NodeItem, id: string): Layer {
  const image = IMAGE.exec(node.text);
  const text = image ? `Image ${image[1]!.split('/').pop()}` : plainText(node.text);
  const name = text || node.name || 'Empty node';
  return {
    id,
    name: short(name),
    ...(node.name && node.name !== name ? { detail: node.name } : {}),
    kind: image ? 'image' : 'node',
    children: [],
    movable: false,
  };
}

/** The node or coordinate name at one end of a path, without its anchor. */
function endName(item: PathItem | undefined): string | undefined {
  if (item?.kind !== 'Coordinate' || item.form !== 'named') return undefined;
  return item.x.replace(/\.[^.]*$/, '').trim() || undefined;
}

function arrowSpec(statement: PathStatement): { start: boolean; end: boolean } {
  const out = { start: false, end: false };
  for (const entry of statement.options?.entries ?? []) {
    if (entry.kind !== 'flag') continue;
    const sides = /^([^-]*)-([^-]*)$/.exec(entry.key);
    if (sides) {
      out.start ||= sides[1] !== '';
      out.end ||= sides[2] !== '';
    }
    // Styles named for arrows, as in the block library.
    else if (/^(flow|skip|arrow)$/.test(entry.key)) out.end = true;
  }
  return out;
}

function describePath(statement: PathStatement): Layer {
  const nodes = statement.items.filter((item): item is NodeItem => item.kind === 'Node');
  if (statement.command === 'node' && nodes.length === 1) {
    return { ...describeNode(nodes[0]!, statement.id), movable: true };
  }
  const children = nodes.map((node) => describeNode(node, node.id));
  const base = { id: statement.id, children, movable: true };
  if (statement.command === 'coordinate') {
    const point = statement.items.find((item) => item.kind === 'CoordinateOperation');
    const name = point && 'name' in point ? point.name : undefined;
    return { ...base, children: [], name: name ? `Point ${name}` : 'Point', kind: 'point' };
  }
  const coordinates = statement.items.filter((item) => item.kind === 'Coordinate');
  const keywords = new Set(
    statement.items.flatMap((item) => (item.kind === 'PathKeyword' ? [item.keyword] : [])),
  );
  const arrow = arrowSpec(statement);
  const from = endName(coordinates[0]);
  const to = endName(coordinates.at(-1));
  const between = from && to && from !== to ? ` from ${from} to ${to}` : '';
  if (arrow.start || arrow.end) {
    const [a, b] = arrow.end ? [from, to] : [to, from];
    const ends = a && b && a !== b ? ` from ${a} to ${b}` : b ? ` to ${b}` : '';
    return { ...base, name: `Arrow${ends}`, kind: 'arrow' };
  }
  for (const shape of ['rectangle', 'circle', 'ellipse', 'grid', 'arc'] as const) {
    if (keywords.has(shape)) {
      const name = shape.charAt(0).toUpperCase() + shape.slice(1);
      return { ...base, name, kind: 'shape' };
    }
  }
  return { ...base, name: `Line${between}`, kind: 'line' };
}

function layersOf(statements: readonly Statement[], from: number): Layer[] {
  return statements.flatMap((statement): Layer[] => {
    if (statement.span.from < from) return [];
    if (statement.kind === 'Path') return [describePath(statement)];
    if (statement.kind === 'Scope') {
      const children = layersOf(statement.body, from);
      const name = `Group of ${children.length}`;
      return [{ id: statement.id, name, kind: 'group', children, movable: true }];
    }
    if (statement.kind === 'Foreach')
      return [
        {
          id: statement.id,
          name: `Repeated for ${statement.variablesRaw ?? 'a list'}`,
          kind: 'repeat',
          children: [],
          movable: true,
        },
      ];
    return [];
  });
}

export function layerTree(snapshot: SessionSnapshot): Layer[] {
  return layersOf(snapshot.parse.figure.body, snapshot.contextLength);
}

export function findLayer(
  layers: readonly Layer[],
  id: string,
  parent?: Layer,
): { layer: Layer; siblings: readonly Layer[]; parent: Layer | undefined } | undefined {
  for (const layer of layers) {
    if (layer.id === id) return { layer, siblings: layers, parent };
    const found = findLayer(layer.children, id, layer);
    if (found) return found;
  }
  return undefined;
}

/** The ids that are drawn for `id`: itself, or what a group holds. */
export function drawnIds(layers: readonly Layer[], id: string): string[] {
  const found = findLayer(layers, id);
  if (found?.layer.kind !== 'group') return [id];
  return found.layer.children.flatMap((child) => drawnIds(layers, child.id));
}

/**
 * Puts the statement `id` just before or after its sibling `target` in the drawing order, as one action: the
 * engine can only send statements to an end, which keeps their order among themselves.
 */
export function dropAction(
  layers: readonly Layer[],
  id: string,
  target: string,
  place: 'before' | 'after',
): EditAction | undefined {
  const found = findLayer(layers, id);
  if (!found?.layer.movable) return undefined;
  const ids = found.siblings.filter((layer) => layer.movable).map((layer) => layer.id);
  const from = ids.indexOf(id);
  const at = ids.indexOf(target);
  if (at < 0 || from < 0) return undefined;
  const slot = place === 'before' ? at : at + 1;
  if (slot === from || slot === from + 1) return undefined;
  // Later in the drawing order: it and everything after the slot go to the front. Earlier: the mirror image.
  return slot > from
    ? { kind: 'reorderElements', elementIds: [id, ...ids.slice(slot)], direction: 'bringToFront' }
    : { kind: 'reorderElements', elementIds: [...ids.slice(0, slot), id], direction: 'sendToBack' };
}
