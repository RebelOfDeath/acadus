import { describe, expect, it } from 'vitest';
import { BRAVE_MODE_SETTING, readBraveMode } from '../../../src/mcp/braveMode';

/** The counterpart of McpBraveModeTest: the switch comes from the user's settings and nowhere else (AGT-25). */
describe('McpBraveModeTest', () => {
  it('names the setting acadus.mcp.braveMode', () => {
    expect(BRAVE_MODE_SETTING).toBe('acadus.mcp.braveMode');
  });

  it('testReadsTheBraveModeSetting: off by default, on when the user setting is true', () => {
    expect(readBraveMode(() => ({}))).toBe(false);
    expect(readBraveMode(() => ({ globalValue: false }))).toBe(false);
    expect(readBraveMode(() => ({ globalValue: true }))).toBe(true);
    expect(readBraveMode(() => ({ globalLocalValue: true }))).toBe(true);
    expect(readBraveMode(() => ({ globalRemoteValue: true }))).toBe(true);
  });

  it('ignores a value of the workspace or a folder, so a repository cannot switch it on', () => {
    expect(readBraveMode(() => ({ workspaceValue: true }))).toBe(false);
    expect(readBraveMode(() => ({ workspaceFolderValue: true }))).toBe(false);
    expect(readBraveMode(() => ({ workspaceValue: true, globalValue: false }))).toBe(false);
  });

  it('counts anything but true as off: a string, a number, a missing setting, a read error', () => {
    expect(readBraveMode(() => ({ globalValue: 'true' }))).toBe(false);
    expect(readBraveMode(() => ({ globalValue: 1 }))).toBe(false);
    expect(readBraveMode(() => undefined)).toBe(false);
    expect(
      readBraveMode(() => {
        throw new Error('unreadable');
      }),
    ).toBe(false);
  });

  it('takes effect on the next read without a restart', () => {
    const state: { globalValue?: boolean } = {};
    expect(readBraveMode(() => state)).toBe(false);
    state.globalValue = true;
    expect(readBraveMode(() => state)).toBe(true);
    state.globalValue = false;
    expect(readBraveMode(() => state)).toBe(false);
  });
});
