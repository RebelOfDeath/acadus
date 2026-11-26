import { describe, expect, it } from 'vitest';
import { RunState, canMove, deriveRunState, isRunState, isTerminalState } from '../../src/model';

describe('RunState', () => {
  it('lists the six states in the order of the Kotlin object', () => {
    expect([...RunState.ALL]).toEqual([
      'queued',
      'running',
      'finished',
      'failed',
      'cancelled',
      'lost',
    ]);
    expect([...RunState.TERMINAL]).toEqual(['finished', 'failed', 'cancelled']);
  });

  it.each([
    ['queued', ['running', 'failed', 'cancelled', 'lost']],
    ['running', ['finished', 'failed', 'cancelled', 'lost']],
    ['lost', ['finished', 'failed', 'cancelled']],
    ['finished', []],
    ['failed', []],
    ['cancelled', []],
  ])('canMove from %s allows exactly %j', (from, allowed) => {
    for (const to of RunState.ALL) {
      expect(canMove(from, to), `${from} -> ${to}`).toBe(allowed.includes(to));
    }
  });

  it('refuses a move to the state the run is already in', () => {
    for (const state of RunState.ALL) expect(canMove(state, state)).toBe(false);
  });

  it('refuses unknown states on either side', () => {
    expect(canMove('paused', 'running')).toBe(false);
    expect(canMove('queued', 'paused')).toBe(false);
    expect(isRunState('paused')).toBe(false);
    expect(isRunState(7)).toBe(false);
  });

  it('knows terminal states (lost is not terminal)', () => {
    expect(isTerminalState('finished')).toBe(true);
    expect(isTerminalState('cancelled')).toBe(true);
    expect(isTerminalState('lost')).toBe(false);
    expect(isTerminalState('running')).toBe(false);
  });

  describe('deriveRunState (version 1 records)', () => {
    it('cancelled wins over everything', () => {
      expect(deriveRunState(0, false, true)).toBe('cancelled');
      expect(deriveRunState(1, true, true)).toBe('cancelled');
    });
    it('a timeout or a nonzero exit code is failed', () => {
      expect(deriveRunState(0, true, false)).toBe('failed');
      expect(deriveRunState(2, false, false)).toBe('failed');
      expect(deriveRunState(-1, false, false)).toBe('failed');
    });
    it('exit 0 without timeout or cancel is finished', () => {
      expect(deriveRunState(0, false, false)).toBe('finished');
    });
  });
});
