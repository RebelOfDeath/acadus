import { type XmlElement, parseXml } from './xml';

/** The value of one `<option>`: plain text, a `<list>` of texts, or a `<map>` of texts. */
export type IdeaValue = string | readonly string[] | Readonly<Record<string, string>>;

export interface IdeaComponent {
  readonly name: string;
  readonly options: ReadonlyMap<string, IdeaValue>;
}

export type IdeaParse =
  { ok: true; components: ReadonlyMap<string, IdeaComponent> } | { ok: false; error: string };

function optionValue(option: XmlElement): IdeaValue | undefined {
  const value = option.attributes['value'];
  if (value !== undefined) return value;
  const list = option.children.find((child) => child.name === 'list');
  if (list) {
    return list.children.flatMap((item) =>
      item.name === 'option' && item.attributes['value'] !== undefined
        ? [item.attributes['value']]
        : [],
    );
  }
  const map = option.children.find((child) => child.name === 'map');
  if (map) {
    const entries: Record<string, string> = {};
    for (const entry of map.children) {
      const key = entry.attributes['key'];
      const mapValue = entry.attributes['value'];
      if (entry.name === 'entry' && key !== undefined && mapValue !== undefined) {
        entries[key] = mapValue;
      }
    }
    return entries;
  }
  return undefined;
}

/**
 * The components of an IntelliJ state file with their options. Options the platform leaves out because they
 * hold the default are not in the result. Elements that are not components or options are ignored.
 */
export function parseIdeaState(xml: string): IdeaParse {
  const parsed = parseXml(xml);
  if (!parsed.ok) return parsed;
  const components = new Map<string, IdeaComponent>();
  for (const element of parsed.root.children) {
    const name = element.attributes['name'];
    if (element.name !== 'component' || name === undefined) continue;
    const options = new Map<string, IdeaValue>();
    for (const option of element.children) {
      const optionName = option.attributes['name'];
      if (option.name !== 'option' || optionName === undefined) continue;
      const value = optionValue(option);
      if (value !== undefined) options.set(optionName, value);
    }
    components.set(name, { name, options });
  }
  return { ok: true, components };
}
