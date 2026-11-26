type Json = Record<string, unknown>;

/** One workstream's contribution: `contributions/<area>.json`, with the shape of `contributes`. */
export interface Fragment {
  /** The file name without `.json`, for example `pdf` or `views`. Fragments merge in name order. */
  readonly area: string;
  readonly contributes: Json;
}

function isPlainObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Merge `extra` into `base` (both shaped like `contributes`). Arrays are concatenated, base first. Objects
 * merge by key, so `menus`, `views` and `viewsContainers` combine per menu, container and location. A key
 * that holds a scalar on both sides is an error, since neither side may silently win.
 */
function mergeInto(base: Json, extra: Json, trail: string, origin: string): Json {
  const out: Json = { ...base };
  for (const [key, value] of Object.entries(extra)) {
    const here = `${trail}${key}`;
    const current = out[key];
    if (current === undefined) {
      out[key] = value;
    } else if (Array.isArray(current) && Array.isArray(value)) {
      out[key] = [...(current as unknown[]), ...(value as unknown[])];
    } else if (isPlainObject(current) && isPlainObject(value)) {
      out[key] = mergeInto(current, value, `${here}.`, origin);
    } else {
      throw new Error(`contributions/${origin}.json sets "${here}", which is already set.`);
    }
  }
  return out;
}

interface IdRule {
  /** What the id names, for the message. */
  readonly what: string;
  /** Reads the ids from merged `contributes`. */
  ids(contributes: Json): string[];
}

function arrayOf(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter(isPlainObject) : [];
}

function strings(items: Json[], field: string): string[] {
  return items.flatMap((item) => (typeof item[field] === 'string' ? [item[field]] : []));
}

const ID_RULES: readonly IdRule[] = [
  { what: 'command', ids: (c) => strings(arrayOf(c['commands']), 'command') },
  {
    what: 'view',
    ids: (c) =>
      Object.values(isPlainObject(c['views']) ? c['views'] : {}).flatMap((v) =>
        strings(arrayOf(v), 'id'),
      ),
  },
  {
    what: 'view container',
    ids: (c) =>
      Object.values(isPlainObject(c['viewsContainers']) ? c['viewsContainers'] : {}).flatMap((v) =>
        strings(arrayOf(v), 'id'),
      ),
  },
  { what: 'submenu', ids: (c) => strings(arrayOf(c['submenus']), 'id') },
  { what: 'walkthrough', ids: (c) => strings(arrayOf(c['walkthroughs']), 'id') },
  { what: 'custom editor', ids: (c) => strings(arrayOf(c['customEditors']), 'viewType') },
  {
    what: 'setting',
    ids: (c) => {
      const sections = Array.isArray(c['configuration'])
        ? arrayOf(c['configuration'])
        : [arrayOf([c['configuration']])[0] ?? {}];
      return sections.flatMap((s) =>
        isPlainObject(s['properties']) ? Object.keys(s['properties']) : [],
      );
    },
  },
];

/** The ids that occur more than once in `contributes`, per kind, for the error message. */
export function duplicateIds(contributes: Json): { what: string; id: string }[] {
  const found: { what: string; id: string }[] = [];
  for (const rule of ID_RULES) {
    const seen = new Set<string>();
    for (const id of rule.ids(contributes)) {
      if (seen.has(id)) found.push({ what: rule.what, id });
      seen.add(id);
    }
  }
  return found;
}

/**
 * `base` with every fragment merged in, in the order of the fragments' area names. Fails when a fragment
 * repeats a command, view, view container, submenu, walkthrough, custom editor or setting id of the base
 * or of an earlier fragment, and names the areas involved.
 */
export function mergeFragments(base: Json, fragments: readonly Fragment[]): Json {
  const ordered = [...fragments].sort((a, b) => (a.area < b.area ? -1 : a.area > b.area ? 1 : 0));
  let merged = base;
  const owners = new Map<string, string>();
  const claim = (contributes: Json, area: string): void => {
    for (const rule of ID_RULES) {
      for (const id of rule.ids(contributes)) {
        const key = `${rule.what}:${id}`;
        const owner = owners.get(key);
        if (owner !== undefined) {
          throw new Error(
            `The ${rule.what} "${id}" is declared twice: by ${owner} and by contributions/${area}.json. Remove one of them.`,
          );
        }
        owners.set(key, `contributions/${area}.json`);
      }
    }
  };
  for (const rule of ID_RULES) {
    for (const id of rule.ids(base)) {
      const key = `${rule.what}:${id}`;
      if (owners.has(key))
        throw new Error(`The ${rule.what} "${id}" is declared twice in the E1 base.`);
      owners.set(key, 'the E1 data in src/contributes');
    }
  }
  for (const fragment of ordered) {
    claim(fragment.contributes, fragment.area);
    merged = mergeInto(merged, fragment.contributes, '', fragment.area);
  }
  return merged;
}
