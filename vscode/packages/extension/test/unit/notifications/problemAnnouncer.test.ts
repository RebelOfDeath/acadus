import { describe, expect, it } from 'vitest';
import { ProblemAnnouncer } from '../../../src/notifications/ProblemAnnouncer';

const A = { message: 'A', path: 'a.yaml' };
const B = { message: 'B' };

describe('ProblemAnnouncer (XC-05)', () => {
  it('announces a new problem, not the same one again, a new one beside it, and again after none', () => {
    const announcer = new ProblemAnnouncer();
    expect(announcer.shouldAnnounce([A])).toBe(true);
    expect(announcer.shouldAnnounce([A])).toBe(false);
    expect(announcer.shouldAnnounce([A, B])).toBe(true);
    expect(announcer.shouldAnnounce([])).toBe(false);
    expect(announcer.shouldAnnounce([A])).toBe(true);
  });

  it('does not announce again when problems only go away', () => {
    const announcer = new ProblemAnnouncer();
    announcer.shouldAnnounce([A, B]);
    expect(announcer.shouldAnnounce([A])).toBe(false);
    expect(announcer.shouldAnnounce([A, B])).toBe(false);
  });

  it('tells apart the same message in two files', () => {
    const announcer = new ProblemAnnouncer();
    announcer.shouldAnnounce([{ message: 'x', path: 'a' }]);
    expect(announcer.shouldAnnounce([{ message: 'x', path: 'b' }])).toBe(true);
  });
});
