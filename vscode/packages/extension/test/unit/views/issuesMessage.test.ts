import { describe, expect, it, vi } from 'vitest';
import { ISSUES_EMPTY, ISSUES_HINT, issuesMessage } from '../../../src/views/issues/IssuesTree';

const stale = [{ kind: 'stale' }];

describe('the message line of the Issues view', () => {
  it('says that nothing needs attention once the state is live, and nothing before', () => {
    const opts = { visible: true, takeHint: () => true };
    expect(issuesMessage(undefined, [], { ...opts, live: true })).toBe(ISSUES_EMPTY);
    expect(issuesMessage(undefined, [], { ...opts, live: false })).toBeUndefined();
    expect(ISSUES_EMPTY).toContain('Nothing is stale, unbound, or broken.');
  });

  it('replaces the empty text when issues appear and brings it back when they go', () => {
    const opts = { live: true, visible: false, takeHint: () => false };
    expect(issuesMessage(ISSUES_EMPTY, [{ kind: 'unbound' }], opts)).toBeUndefined();
    expect(issuesMessage(undefined, [], opts)).toBe(ISSUES_EMPTY);
  });

  it('shows the hint once for a stale artifact, only while the view is showing', () => {
    const takeHint = vi.fn(() => true);
    expect(
      issuesMessage(undefined, stale, { live: true, visible: false, takeHint }),
    ).toBeUndefined();
    expect(takeHint).not.toHaveBeenCalled();
    expect(issuesMessage(undefined, stale, { live: true, visible: true, takeHint })).toBe(
      ISSUES_HINT,
    );
    expect(takeHint).toHaveBeenCalledOnce();
  });

  it('keeps the hint while stale artifacts remain, without taking it again, and drops it when they are gone', () => {
    const takeHint = vi.fn(() => true);
    expect(issuesMessage(ISSUES_HINT, stale, { live: true, visible: true, takeHint })).toBe(
      ISSUES_HINT,
    );
    expect(takeHint).not.toHaveBeenCalled();
    expect(
      issuesMessage(ISSUES_HINT, [{ kind: 'unbound' }], { live: true, visible: true, takeHint }),
    ).toBeUndefined();
  });

  it('does not show the hint when it was shown before', () => {
    expect(
      issuesMessage(undefined, stale, { live: true, visible: true, takeHint: () => false }),
    ).toBeUndefined();
  });

  it('points at a play button that the Issues title has', async () => {
    const { MENUS } = await import('../../../src/contributes/menus');
    expect(ISSUES_HINT).toContain('title bar of this view');
    expect(
      (MENUS['view/title'] ?? []).some(
        (i) => i.command === 'acadus.regenerateAllStale' && i.when === 'view == acadus.issues',
      ),
    ).toBe(true);
  });
});
