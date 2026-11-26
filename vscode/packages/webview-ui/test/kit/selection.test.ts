import { describe, expect, it } from 'vitest';
import {
  EMPTY_SELECTION,
  move,
  moveTo,
  reconcile,
  select,
  selectAll,
  type SelectionState,
} from '../../src/kit/selection';

const keys = ['a', 'b', 'c', 'd', 'e'];

describe('selection rules', () => {
  it('a plain click selects one row and makes it the anchor', () => {
    const state = select(EMPTY_SELECTION, keys, 'c', {}, true);
    expect(state).toEqual({ selected: ['c'], active: 'c', anchor: 'c' });
  });

  it('ignores a key that is not a row', () => {
    expect(select(EMPTY_SELECTION, keys, 'zzz', {}, true)).toBe(EMPTY_SELECTION);
  });

  it('single selection ignores the modifiers', () => {
    const first = select(EMPTY_SELECTION, keys, 'a', {}, false);
    expect(select(first, keys, 'c', { shift: true }, false).selected).toEqual(['c']);
    expect(select(first, keys, 'c', { toggle: true }, false).selected).toEqual(['c']);
  });

  it('Ctrl or Cmd click toggles a row in and out', () => {
    let state = select(EMPTY_SELECTION, keys, 'b', {}, true);
    state = select(state, keys, 'd', { toggle: true }, true);
    expect(state.selected).toEqual(['b', 'd']);
    state = select(state, keys, 'b', { toggle: true }, true);
    expect(state.selected).toEqual(['d']);
  });

  it('Shift click selects the range from the anchor in row order, in either direction', () => {
    const start = select(EMPTY_SELECTION, keys, 'c', {}, true);
    expect(select(start, keys, 'e', { shift: true }, true).selected).toEqual(['c', 'd', 'e']);
    expect(select(start, keys, 'a', { shift: true }, true).selected).toEqual(['a', 'b', 'c']);
  });

  it('Shift click without an anchor selects just that row', () => {
    expect(select(EMPTY_SELECTION, keys, 'd', { shift: true }, true).selected).toEqual(['d']);
  });

  it('arrow moves select the next row and clamp at the ends', () => {
    let state = select(EMPTY_SELECTION, keys, 'a', {}, true);
    state = move(state, keys, -1, {}, true);
    expect(state.active).toBe('a');
    state = move(state, keys, 2, {}, true);
    expect(state).toMatchObject({ selected: ['c'], active: 'c' });
    state = move(state, keys, 99, {}, true);
    expect(state.active).toBe('e');
  });

  it('a move with nothing active starts at the first row going down and the last going up', () => {
    expect(move(EMPTY_SELECTION, keys, 1, {}, true).active).toBe('a');
    expect(move(EMPTY_SELECTION, keys, -1, {}, true).active).toBe('e');
  });

  it('Shift with an arrow grows the selection from the anchor', () => {
    let state = select(EMPTY_SELECTION, keys, 'b', {}, true);
    state = move(state, keys, 1, { shift: true }, true);
    state = move(state, keys, 1, { shift: true }, true);
    expect(state.selected).toEqual(['b', 'c', 'd']);
    state = move(state, keys, -1, { shift: true }, true);
    expect(state.selected).toEqual(['b', 'c']);
  });

  it('Ctrl with an arrow moves only the focus', () => {
    const start = select(EMPTY_SELECTION, keys, 'a', {}, true);
    const moved = move(start, keys, 2, { toggle: true }, true);
    expect(moved).toMatchObject({ selected: ['a'], active: 'c' });
  });

  it('moves to the first and last row, and select all keeps row order', () => {
    expect(moveTo(EMPTY_SELECTION, keys, 'last', {}, true).selected).toEqual(['e']);
    expect(moveTo(EMPTY_SELECTION, keys, 'first', {}, true).selected).toEqual(['a']);
    expect(moveTo(EMPTY_SELECTION, [], 'first', {}, true)).toBe(EMPTY_SELECTION);
    expect(selectAll(keys, true, EMPTY_SELECTION).selected).toEqual(keys);
    expect(selectAll(keys, false, EMPTY_SELECTION)).toBe(EMPTY_SELECTION);
  });

  it('drops keys that went away and keeps the state when nothing changed', () => {
    const state: SelectionState = { selected: ['b', 'c'], active: 'c', anchor: 'b' };
    expect(reconcile(state, keys)).toBe(state);
    expect(reconcile(state, ['a', 'b'])).toEqual({ selected: ['b'], active: 'b', anchor: 'b' });
    expect(reconcile(state, [])).toEqual({ selected: [], active: undefined, anchor: undefined });
  });
});
