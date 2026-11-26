/**
 * Selection rules of lists and tables, as pure functions over row keys, so the keyboard and the mouse behave
 * the same and the rules can be tested without a DOM.
 */

export interface SelectionState {
  /** Selected keys, in the order of the rows. */
  readonly selected: readonly string[];
  /** The row that has the keyboard focus. */
  readonly active: string | undefined;
  /** The row a Shift range grows from. */
  readonly anchor: string | undefined;
}

export const EMPTY_SELECTION: SelectionState = {
  selected: [],
  active: undefined,
  anchor: undefined,
};

export interface Modifiers {
  readonly shift?: boolean;
  /** Ctrl on Windows and Linux, Cmd on macOS. */
  readonly toggle?: boolean;
}

function inRowOrder(keys: readonly string[], selected: ReadonlySet<string>): string[] {
  return keys.filter((key) => selected.has(key));
}

function range(keys: readonly string[], a: string, b: string): string[] {
  const from = keys.indexOf(a);
  const to = keys.indexOf(b);
  if (from < 0 || to < 0) return [b].filter((key) => keys.includes(key));
  return keys.slice(Math.min(from, to), Math.max(from, to) + 1);
}

/** A click or a key that selects `key`. With `multiple` false, only the plain case applies. */
export function select(
  state: SelectionState,
  keys: readonly string[],
  key: string,
  modifiers: Modifiers,
  multiple: boolean,
): SelectionState {
  if (!keys.includes(key)) return state;
  if (!multiple || (!modifiers.shift && !modifiers.toggle)) {
    return { selected: [key], active: key, anchor: key };
  }
  if (modifiers.shift) {
    const anchor = state.anchor !== undefined && keys.includes(state.anchor) ? state.anchor : key;
    const base = modifiers.toggle ? new Set(state.selected) : new Set<string>();
    for (const item of range(keys, anchor, key)) base.add(item);
    return { selected: inRowOrder(keys, base), active: key, anchor };
  }
  const next = new Set(state.selected);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return { selected: inRowOrder(keys, next), active: key, anchor: key };
}

/** Move the active row by `delta` rows (clamped). Plain moves select the new row, Shift extends the range. */
export function move(
  state: SelectionState,
  keys: readonly string[],
  delta: number,
  modifiers: Modifiers,
  multiple: boolean,
): SelectionState {
  if (keys.length === 0) return EMPTY_SELECTION;
  const current = state.active === undefined ? -1 : keys.indexOf(state.active);
  const index = Math.min(
    keys.length - 1,
    Math.max(0, (current < 0 ? (delta > 0 ? -1 : keys.length) : current) + delta),
  );
  const key = keys[index];
  if (key === undefined) return state;
  // A move with Ctrl only moves the focus.
  if (modifiers.toggle && !modifiers.shift && multiple) return { ...state, active: key };
  return select(state, keys, key, { shift: modifiers.shift }, multiple);
}

export function moveTo(
  state: SelectionState,
  keys: readonly string[],
  where: 'first' | 'last',
  modifiers: Modifiers,
  multiple: boolean,
): SelectionState {
  const key = where === 'first' ? keys[0] : keys[keys.length - 1];
  if (key === undefined) return EMPTY_SELECTION;
  return select(state, keys, key, { shift: modifiers.shift }, multiple);
}

export function selectAll(
  keys: readonly string[],
  multiple: boolean,
  state: SelectionState,
): SelectionState {
  if (!multiple || keys.length === 0) return state;
  return { selected: [...keys], active: state.active ?? keys[0], anchor: keys[0] };
}

/** Keep only the keys that still exist, for when the rows change under the selection. */
export function reconcile(state: SelectionState, keys: readonly string[]): SelectionState {
  const known = new Set(keys);
  const selected = state.selected.filter((key) => known.has(key));
  const active = state.active !== undefined && known.has(state.active) ? state.active : selected[0];
  const anchor = state.anchor !== undefined && known.has(state.anchor) ? state.anchor : active;
  if (
    selected.length === state.selected.length &&
    active === state.active &&
    anchor === state.anchor
  ) {
    return state;
  }
  return { selected, active, anchor };
}
