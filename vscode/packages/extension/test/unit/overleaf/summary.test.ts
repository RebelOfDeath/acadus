import { describe, expect, it } from 'vitest';
import { OVERLEAF_RESOLVE_COMMAND, overleafPushBlockedMessage } from '@acadus/core';
import { commandTitle } from '../../../src/contributes/commands';
import { failureText, pullSummary, pushSummary } from '../../../src/overleaf/summary';

describe('Overleaf summaries', () => {
  it('pluralises the pull summary and adds the reviewed conflicts', () => {
    expect(pullSummary(1, 0)).toBe('1 file updated from Overleaf.');
    expect(pullSummary(0, 0)).toBe('0 files updated from Overleaf.');
    expect(pullSummary(3, 1)).toBe('3 files updated from Overleaf. 1 conflict reviewed.');
    expect(pullSummary(2, 4)).toBe('2 files updated from Overleaf. 4 conflicts reviewed.');
  });

  it('says what a push did', () => {
    expect(pushSummary({ success: true, changedFiles: [], conflicts: [] })).toBe(
      'Push finished. Nothing had changed.',
    );
    expect(pushSummary({ success: true, changedFiles: ['a'], conflicts: [] })).toBe(
      'Push finished. 1 file changed.',
    );
    expect(pushSummary({ success: true, changedFiles: ['a', 'b'], conflicts: [] })).toBe(
      'Push finished. 2 files changed.',
    );
  });

  it('shows the error of a failed result, or Unknown error', () => {
    expect(
      failureText({ success: false, changedFiles: [], conflicts: [], error: 'No route' }),
    ).toBe('No route');
    expect(failureText({ success: false, changedFiles: [], conflicts: [], error: '  ' })).toBe(
      'Unknown error',
    );
    expect(failureText({ success: false, changedFiles: [], conflicts: [] })).toBe('Unknown error');
  });

  it('names the Pull command in the blocked push message exactly as the palette shows it', () => {
    expect(OVERLEAF_RESOLVE_COMMAND).toBe(commandTitle('acadus.pullFromOverleaf'));
    expect(overleafPushBlockedMessage([{ path: 'main.tex' }])).toContain(
      `Run "${commandTitle('acadus.pullFromOverleaf')}"`,
    );
  });
});
