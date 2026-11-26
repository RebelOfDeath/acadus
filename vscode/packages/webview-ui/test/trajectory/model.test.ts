import { describe, expect, it } from 'vitest';
import {
  formatWhen,
  headingText,
  kindCounts,
  sidesText,
  versionsOf,
  visibleEvents,
  whatText,
} from '../../src/trajectory/model';
import type { TrajectoryKind, TrajectoryRowData } from '../../src/trajectory/protocol';

function event(
  index: number,
  kind: TrajectoryKind,
  version: number | null,
  extra: Partial<TrajectoryRowData> = {},
): TrajectoryRowData {
  return {
    index,
    at: null,
    atText: '',
    kind,
    title: `t${index}`,
    detail: '',
    version,
    sides: ['kb'],
    targets: [],
    ...extra,
  };
}

const events = [
  event(0, 'version', 1),
  event(1, 'grounding', 1),
  event(2, 'version', 2),
  event(3, 'run', 2),
  event(4, 'result', null),
  event(5, 'plan', 1),
];

describe('the filters of the trajectory (IDX-30, IDX-29, ACT-76)', () => {
  it('counts only the kinds that occur, in the order of the kinds', () => {
    expect(kindCounts(events)).toEqual([
      { kind: 'version', count: 2 },
      { kind: 'grounding', count: 1 },
      { kind: 'plan', count: 1 },
      { kind: 'run', count: 1 },
      { kind: 'result', count: 1 },
    ]);
    expect(kindCounts([])).toEqual([]);
  });

  it('removes the rows of a kind that is switched off', () => {
    const shown = visibleEvents(events, new Set<TrajectoryKind>(['version']), undefined);
    expect(shown.map((e) => e.index)).toEqual([1, 3, 4, 5]);
    expect(visibleEvents(events, new Set<TrajectoryKind>(), undefined)).toHaveLength(6);
    expect(
      visibleEvents(
        events,
        new Set<TrajectoryKind>(['version', 'grounding', 'plan', 'run', 'result']),
        undefined,
      ),
    ).toEqual([]);
  });

  it('keeps the events of the chosen version and those that name none', () => {
    const shown = visibleEvents(events, new Set(), 2);
    expect(shown.map((e) => e.index)).toEqual([2, 3, 4]);
  });

  it('combines the kind and the version', () => {
    expect(visibleEvents(events, new Set<TrajectoryKind>(['run']), 2).map((e) => e.index)).toEqual([
      2, 4,
    ]);
  });

  it('lists the versions that events name, ascending and once', () => {
    expect(versionsOf(events)).toEqual([1, 2]);
    expect(versionsOf([event(0, 'status', null)])).toEqual([]);
    expect(versionsOf([event(0, 'run', 10), event(1, 'run', 2)])).toEqual([2, 10]);
  });
});

describe('the cells of the trajectory (IDX-30)', () => {
  it('writes the time as yyyy-MM-dd HH:mm in the local time zone', () => {
    const at = new Date(2026, 9, 31, 7, 5).getTime();
    expect(formatWhen(at, '2026-10-31T07:05:00Z')).toBe('2026-10-31 07:05');
  });

  it('falls back to the text of the source, then to unknown', () => {
    expect(formatWhen(null, 'last Tuesday')).toBe('last Tuesday');
    expect(formatWhen(null, '  ')).toBe('unknown');
    expect(formatWhen(null, '')).toBe('unknown');
    expect(formatWhen(Number.NaN, 'x')).toBe('x');
  });

  it('says Both, Knowledge base or Project', () => {
    expect(sidesText(['kb', 'project'])).toBe('Both');
    expect(sidesText(['project', 'kb'])).toBe('Both');
    expect(sidesText(['kb'])).toBe('Knowledge base');
    expect(sidesText(['project'])).toBe('Project');
  });

  it('joins the title and the detail, and shows the title alone when there is no detail', () => {
    expect(whatText({ title: 'Plan', detail: 'Depth probe' })).toBe('Plan: Depth probe');
    expect(whatText({ title: 'Plan', detail: '  ' })).toBe('Plan');
  });

  it('heads the page with the title or id, the id, the status and the version', () => {
    expect(
      headingText({
        title: 'Depth helps',
        ideaId: 'idea-a-abcdef',
        status: 'tested',
        currentVersion: 3,
      }),
    ).toBe('Depth helps (idea-a-abcdef), tested, version 3');
    expect(
      headingText({ title: null, ideaId: 'idea-a-abcdef', status: null, currentVersion: null }),
    ).toBe('idea-a-abcdef (idea-a-abcdef)');
  });
});
