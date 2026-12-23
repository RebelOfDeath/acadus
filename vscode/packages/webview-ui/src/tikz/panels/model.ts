/**
 * What the inspector shows and writes, without any markup. A field gathers one property of every selected element;
 * writing it gives a single action, so one undo step, whatever the number of elements.
 */
import type {
  EditAction,
  InspectorDescriptor,
  InspectorProperty,
  PropertyWriteMutation,
  SceneElement,
  SessionSnapshot,
} from '@acadus/tikz-engine';
import type { EngineModule } from '../engine';
import { parseOptionsOf } from './engine';
import { formatNumber, parseQuantity, UNIT_PT } from './units';

type SetProperty = Extract<EditAction, { kind: 'setProperty' }>;

export interface Target {
  /** The id in the selection. */
  id: string;
  element: SceneElement;
  descriptor: InspectorDescriptor;
}

export type Origin =
  | { kind: 'own' | 'path' | 'picture' | 'scope' | 'every' | 'preamble' | 'default' }
  | {
      kind: 'style';
      name: string;
      /** Where to write to change the style itself, undefined when it cannot be edited here. */
      targetId?: string;
      reason?: string;
    };

export type FontAspect = 'size' | 'family' | 'weight' | 'style';

export interface Item {
  target: Target;
  property: InspectorProperty;
  origin: Origin;
}

export interface Field {
  /** Stable across selections: the property id, with the aspect for a font. */
  key: string;
  section: string;
  label: string;
  kind: InspectorProperty['kind'];
  aspect?: FontAspect;
  items: Item[];
  value: FieldValue;
  /** The selected elements differ; `value` is that of the first. */
  mixed: boolean;
  readOnly?: string;
  /** Set when every element takes the value from the same named style. */
  style?: Extract<Origin, { kind: 'style' }>;
  /** The origin when every element agrees. */
  origin?: Origin;
}

export type FieldValue = string | number | boolean | null;

export interface Section {
  id: string;
  title: string;
  fields: Field[];
  /** The switch in the header of the stroke and fill sections. */
  paint?: { enabled: boolean; mixed: boolean; items: Item[]; writable: boolean };
}

/** The element of a source id that the inspector reads: its box or path before its text, never a label or pin. */
export function primaryElement(snapshot: SessionSnapshot, id: string): SceneElement | undefined {
  const elements = snapshot.semantic.scene.elements.filter(
    (element) => element.sourceRef.sourceId === id,
  );
  const own = elements.filter((element) => !element.adornment);
  return own.find((element) => element.kind !== 'Text') ?? own[0] ?? elements[0];
}

export function targetsOf(
  engine: EngineModule,
  snapshot: SessionSnapshot,
  selection: readonly string[],
): Target[] {
  const parseOptions = parseOptionsOf(engine, snapshot);
  const inspected = {
    source: snapshot.parse.source,
    editHandles: snapshot.semantic.editHandles,
    parseOptions,
  };
  return selection.flatMap((id) => {
    const element = primaryElement(snapshot, id);
    if (!element) return [];
    return [{ id, element, descriptor: engine.getInspectorDescriptor(element, inspected) }];
  });
}

function writeOf(property: InspectorProperty) {
  return 'write' in property ? property.write : undefined;
}

export function readValue(property: InspectorProperty, aspect?: FontAspect): FieldValue {
  switch (property.kind) {
    case 'color':
      return property.syntaxValue ?? property.value;
    case 'roundedCorners':
      return property.enabled ? property.radius : 0;
    case 'nodeFont':
      if (aspect === 'size')
        return property.sizePreset === 'custom'
          ? (property.customSizePt ?? '')
          : property.sizePreset;
      if (aspect === 'family') return property.family;
      if (aspect === 'weight') return property.weight;
      return property.style;
    default:
      return 'value' in property ? property.value : null;
  }
}

const normalize = (key: string) =>
  key
    .trim()
    .replace(/^\/tikz\//, '')
    .replace(/\s+/g, ' ');

/** The option keys that could have set a property. */
function keysOf(engine: EngineModule, property: InspectorProperty): Set<string> {
  const write = writeOf(property);
  const keys = new Set<string>();
  const add = (key: string | undefined) => key && keys.add(normalize(key));
  add(write?.key);
  for (const key of engine.candidateKeysForProperty(write?.propertyId ?? property.id)) add(key);
  if (property.kind === 'color') add(property.syntaxValue ?? undefined);
  if (property.kind === 'nodeFont') {
    add('font');
    add('node font');
  }
  if (property.kind === 'arrowTip') {
    for (const key of ['->', '<-', '<->', '-', 'arrows']) add(key);
    for (const option of property.write.arrowContext.clearKeys) add(option);
  }
  return keys;
}

/** Where the value in effect comes from, reading the style chain from the last layer backwards. */
export function originOf(
  engine: EngineModule,
  snapshot: SessionSnapshot,
  target: Target,
  property: InspectorProperty,
): Origin {
  const keys = keysOf(engine, property);
  const chain = target.element.styleChain;
  const styles = chain.filter((entry) => entry.kind === 'named-style');
  const named = (entry: (typeof chain)[number] & { kind: 'named-style' }): Origin => {
    const span = entry.sourceRef?.sourceSpan;
    const base = { kind: 'style' as const, name: entry.styleName };
    if (!span) return { ...base, reason: 'This style is built in.' };
    if (span.from < snapshot.contextLength)
      return { ...base, reason: 'This style is defined in the preamble of the paper.' };
    return { ...base, targetId: engine.makeStyleSourceTargetId(span) };
  };
  const sets = (entry: (typeof chain)[number]) =>
    entry.rawOptions.some((list) =>
      list.entries.some((option) => 'key' in option && keys.has(normalize(option.key))),
    );
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const entry = chain[index]!;
    if (!sets(entry)) continue;
    if (entry.kind === 'named-style') return named(entry);
    if (entry.kind === 'command') {
      // In `[fill=red, box]` the style comes after the key and wins, though the chain lists it earlier.
      const options = entry.rawOptions.flatMap((list) => list.entries);
      const at = options.findLastIndex((o) => 'key' in o && keys.has(normalize(o.key)));
      const later = styles.findLast(
        (style) =>
          sets(style) &&
          options.slice(at + 1).some((o) => 'key' in o && normalize(o.key) === style.styleName),
      );
      if (later) return named(later);
      const sourceId = entry.sourceRef?.sourceId;
      const own = sourceId === target.id || sourceId === target.descriptor.writeTargetId;
      return { kind: own ? 'own' : 'path' };
    }
    const span = entry.sourceRef?.sourceSpan;
    if (span && span.from < snapshot.contextLength) return { kind: 'preamble' };
    if (entry.kind === 'scope')
      return { kind: entry.sourceRef?.sourceId === 'figure-options' ? 'picture' : 'scope' };
    if (entry.kind === 'every-node' || entry.kind === 'every-shape') return { kind: 'every' };
    return { kind: 'default' };
  }
  return { kind: 'default' };
}

const SECTION_TITLES: Record<string, string> = {
  node: 'Shape',
  stroke: 'Stroke',
  fill: 'Fill',
  path: 'Line shape and arrows',
  text: 'Text style',
  transform: 'Transform',
  grid: 'Grid',
  adornment: 'Label',
  'path-attached-node': 'Position on the line',
};
const SECTION_ORDER = [
  'node',
  'fill',
  'stroke',
  'path',
  'text',
  'path-attached-node',
  'adornment',
  'grid',
  'transform',
];

/** Properties of a node that are about its text are shown with the text. */
const TEXT_STYLE = new Set(['node-font', 'node-text-color', 'node-text-align', 'node-text-width']);
const HIDDEN = new Set(['shadow-preset', 'fill-pattern-option']);

/** The engine's labels rely on the section heading, which a screen reader does not repeat with the field. */
const FULL_LABELS: Record<string, string> = {
  'fill-color': 'Fill color',
  'stroke-color': 'Stroke color',
  'text-color': 'Text color',
  'node-text-color': 'Text color',
  'fill-opacity': 'Fill opacity',
  'stroke-opacity': 'Stroke opacity',
};

const FONT_ASPECTS: [FontAspect, string][] = [
  ['size', 'Font size'],
  ['family', 'Font family'],
  ['weight', 'Font weight'],
  ['style', 'Font style'],
];

function sameOrigin(a: Origin, b: Origin): boolean {
  return (
    a.kind === b.kind &&
    (a.kind !== 'style' || (b.kind === 'style' && a.name === b.name && a.targetId === b.targetId))
  );
}

/** Lengths the engine reads from the element's own options only, so a value from a style has to be read here. */
const INHERITED_LENGTHS: Record<string, string> = {
  'node-inner-sep': 'inner sep',
  'node-text-width': 'text width',
  'node-minimum-width': 'minimum width',
  'node-minimum-height': 'minimum height',
};

/** The property with the value the element has, where a style or an enclosing option list sets it. */
function inEffect(target: Target, property: InspectorProperty, origin: Origin): InspectorProperty {
  const key = INHERITED_LENGTHS[property.id];
  if (!key || origin.kind === 'own' || origin.kind === 'default') return property;
  const keys = key.startsWith('minimum ') ? [key, 'minimum size'] : [key];
  let raw: string | undefined;
  for (const entry of target.element.styleChain) {
    for (const list of entry.rawOptions) {
      for (const option of list.entries) {
        if (option.kind === 'kv' && keys.includes(normalize(option.key))) raw = option.valueRaw;
      }
    }
  }
  const quantity = raw === undefined ? undefined : parseQuantity(raw.replace(/[{}]/g, ''), 'pt');
  const scale = quantity && UNIT_PT[quantity.unit];
  if (!quantity || scale === undefined) return property;
  return { ...property, value: quantity.value * scale } as InspectorProperty;
}

/** The properties every target has, in sections. */
export function sectionsOf(
  engine: EngineModule,
  snapshot: SessionSnapshot,
  targets: readonly Target[],
): Section[] {
  const [first, ...rest] = targets;
  if (!first) return [];
  const bySection = new Map<string, Section>();
  const lookup = (target: Target, id: string) => {
    for (const section of target.descriptor.sections)
      for (const property of section.properties) if (property.id === id) return property;
    return undefined;
  };
  for (const source of first.descriptor.sections) {
    for (const property of source.properties) {
      if (HIDDEN.has(property.id)) continue;
      const properties = [property, ...rest.map((target) => lookup(target, property.id))];
      if (properties.some((other) => !other || other.kind !== property.kind)) continue;
      const items: Item[] = properties.map((other, index) => {
        const origin = originOf(engine, snapshot, targets[index]!, other!);
        return {
          target: targets[index]!,
          property: inEffect(targets[index]!, other!, origin),
          origin,
        };
      });
      const id = TEXT_STYLE.has(property.id) ? 'text' : source.id;
      let section = bySection.get(id);
      if (!section) {
        section = { id, title: SECTION_TITLES[id] ?? source.title, fields: [] };
        bySection.set(id, section);
      }
      const aspects: [FontAspect | undefined, string][] =
        property.kind === 'nodeFont'
          ? FONT_ASPECTS
          : [[undefined, FULL_LABELS[property.id] ?? property.label]];
      for (const [aspect, label] of aspects) {
        const values = items.map((item) => readValue(item.property, aspect));
        const blocked = items.map((item) => blockedReason(item));
        const origin = items[0]!.origin;
        const agreed = items.every((item) => sameOrigin(item.origin, origin));
        section.fields.push({
          key: aspect ? `${property.id}:${aspect}` : property.id,
          section: id,
          label,
          kind: property.kind,
          ...(aspect ? { aspect } : {}),
          items,
          value: values[0]!,
          mixed: values.some((value) => value !== values[0]),
          ...(blocked.every(Boolean) ? { readOnly: blocked[0]! } : {}),
          ...(agreed ? { origin } : {}),
          ...(agreed && origin.kind === 'style' ? { style: origin } : {}),
        });
      }
    }
    if (source.toggle) {
      const toggles = targets.map(
        (target) => target.descriptor.sections.find((section) => section.id === source.id)?.toggle,
      );
      const section = bySection.get(source.id);
      if (section && toggles.every(Boolean)) {
        section.paint = {
          enabled: toggles.every((toggle) => toggle!.enabled),
          mixed: toggles.some((toggle) => toggle!.enabled !== toggles[0]!.enabled),
          writable: toggles.some((toggle) => toggle!.write.writable),
          items: [],
        };
      }
    }
  }
  return [...bySection.values()].sort(
    (a, b) => SECTION_ORDER.indexOf(a.id) - SECTION_ORDER.indexOf(b.id),
  );
}

function blockedReason(item: Item): string | undefined {
  const write = writeOf(item.property);
  if (item.property.readOnlyReason) return item.property.readOnlyReason;
  if (!write) return 'This value cannot be changed here.';
  if (!write.writable || !write.elementId)
    return (
      write.reason ?? item.target.descriptor.readOnlyReason ?? 'This value cannot be changed here.'
    );
  return undefined;
}

/** The option changes that give `property` the value. */
export function mutationsFor(
  engine: EngineModule,
  property: InspectorProperty,
  value: FieldValue,
  aspect?: FontAspect,
): PropertyWriteMutation[] {
  const write = writeOf(property);
  if (!write) return [];
  const text = value === null ? '' : String(value);
  const number = Number(value);
  const clearKeys = 'clearKeys' in property ? property.clearKeys : undefined;
  const plain = (next: string): PropertyWriteMutation[] => [
    {
      key: write.key,
      value: next,
      ...(write.propertyId ? { propertyId: write.propertyId } : {}),
      ...(clearKeys ? { clearKeys } : {}),
    },
  ];
  const request = engine.buildPropertyMutationsFromRequest;
  switch (property.kind) {
    case 'color': {
      // The old notation may be a bare flag such as `[red]`, which has to go.
      const old = property.syntaxValue?.trim();
      const extra = old ? [old] : [];
      if (text === 'none' && write.key === 'text')
        return [{ key: 'text', value: '', clearKeys: ['text', 'text color', ...extra] }];
      return [{ ...plain(text)[0]!, ...(extra.length ? { clearKeys: extra } : {}) }];
    }
    case 'number':
      if (write.transformContext)
        return request({
          kind: 'transform',
          current: write.transformContext,
          key: write.transformContext.key,
          value: number,
        });
      return plain(`${formatNumber(number, 4)}${property.unit === 'pt' ? 'pt' : ''}`);
    case 'length':
      if (property.id === 'node-inner-sep')
        return request({ kind: 'node-inner-sep', value: number });
      return plain(`${formatNumber(number)}pt`);
    case 'optionalLength':
      return plain(value === null || value === '' ? '' : `${formatNumber(number)}pt`);
    case 'slider':
      return plain(formatNumber(number));
    case 'lineWidth':
      return request({ kind: 'line-width-value', value: `${formatNumber(number)}pt` });
    case 'dashStyle':
      return request({ kind: 'dash-style', value: text as never });
    case 'lineCap':
      return request({ kind: 'line-cap', value: text as never });
    case 'lineJoin':
      return request({ kind: 'line-join', value: text as never });
    case 'nodeShape':
      return request({ kind: 'node-shape', value: text as never });
    case 'fillMode':
      return request({ kind: 'fill-mode', value: text as never, context: property.context });
    case 'fillShading':
      return request({ kind: 'fill-shading', value: text as never });
    case 'fillPattern':
      return request({ kind: 'fill-pattern', value: text as never });
    case 'roundedCorners':
      return request({
        kind: 'rounded-corners',
        enabled: number > 0,
        radius: number > 0 ? number : property.radius,
        disableRequiresSharpCorners: property.disableRequiresSharpCorners,
      });
    case 'pathMorphingDecoration':
      return engine.buildPathMorphingDecorationSetPropertyMutations(text as never);
    case 'arrowTip':
      return [
        engine.buildArrowTipSetPropertyMutation(
          property.write.arrowContext,
          property.side,
          text as never,
        ),
      ];
    case 'nodeFont': {
      const font = {
        family: property.family,
        weight: property.weight,
        style: property.style,
        sizePreset: property.sizePreset,
        customSizePt: property.customSizePt,
      };
      if (aspect === 'size') {
        const preset = property.sizeOptions.find((option) => option.value === text);
        font.sizePreset = preset ? preset.value : 'custom';
        font.customSizePt = preset ? null : number;
      } else if (aspect) {
        (font as Record<string, unknown>)[aspect] = text;
      }
      return [engine.buildNodeFontSetPropertyMutation(property.context, font)];
    }
    case 'boolean':
      return plain(value ? (property.trueValue ?? 'true') : (property.falseValue ?? 'false'));
    case 'nodeTextAlign':
      return plain(text === 'unset' ? '' : text);
    default:
      return plain(text);
  }
}

function single(actions: SetProperty[]): EditAction | undefined {
  if (actions.length === 0) return undefined;
  return actions.length === 1 ? actions[0] : { kind: 'setProperties', actions };
}

/**
 * The action that writes `value` into every element of the field. With `toStyle`, the shared named style is changed
 * once. Undefined when nothing can be written.
 */
export function fieldAction(
  engine: EngineModule,
  field: Field,
  value: FieldValue,
  toStyle = false,
): EditAction | undefined {
  const styleTarget = toStyle ? field.style?.targetId : undefined;
  const items = styleTarget ? field.items.slice(0, 1) : field.items;
  return single(
    items.flatMap((item) => {
      if (!styleTarget && blockedReason(item)) return [];
      const write = writeOf(item.property)!;
      return mutationsFor(engine, item.property, value, field.aspect).map((mutation) => ({
        kind: 'setProperty' as const,
        elementId: styleTarget ?? write.elementId,
        level: styleTarget ? ('named-style' as const) : write.level,
        ...mutation,
      }));
    }),
  );
}

/** Switches the stroke or fill of every target on or off. */
export function paintAction(
  targets: readonly Target[],
  section: string,
  enabled: boolean,
): EditAction | undefined {
  return single(
    targets.flatMap((target) => {
      const toggle = target.descriptor.sections.find((s) => s.id === section)?.toggle;
      if (!toggle || !toggle.write.writable || toggle.enabled === enabled) return [];
      return (enabled ? toggle.enable : toggle.disable).map((mutation) => ({
        kind: 'setProperty' as const,
        elementId: toggle.write.elementId,
        level: toggle.write.level,
        ...mutation,
      }));
    }),
  );
}
