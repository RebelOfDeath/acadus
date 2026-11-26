import { describe, expect, it } from 'vitest';
import { InMemorySettings } from '@acadus/core/testing';
import { BRAVE_MODE_SETTING, readBraveMode } from '../../../src/mcp/braveMode';

/** The counterpart of McpBraveModeTest: the switch comes from the user's settings and nowhere else (AGT-25). */
describe('McpBraveModeTest', () => {
  it('names the setting acadus.mcp.braveMode', () => {
    expect(BRAVE_MODE_SETTING).toBe('acadus.mcp.braveMode');
  });

  it('testReadsTheBraveModeSetting: off by default, on when the user setting is true', () => {
    expect(readBraveMode(new InMemorySettings())).toBe(false);
    expect(readBraveMode(new InMemorySettings({ user: { 'acadus.mcp.braveMode': false } }))).toBe(
      false,
    );
    expect(readBraveMode(new InMemorySettings({ user: { 'acadus.mcp.braveMode': true } }))).toBe(
      true,
    );
  });

  it('ignores a value of the workspace, so a repository cannot switch it on', () => {
    expect(
      readBraveMode(new InMemorySettings({ workspace: { 'acadus.mcp.braveMode': true } })),
    ).toBe(false);
    expect(
      readBraveMode(
        new InMemorySettings({
          user: { 'acadus.mcp.braveMode': false },
          workspace: { 'acadus.mcp.braveMode': true },
        }),
      ),
    ).toBe(false);
  });

  it('counts anything but true as off: a string, a number, no folder, a read error', () => {
    expect(
      readBraveMode(new InMemorySettings({ user: { 'acadus.mcp.braveMode': 'true' as never } })),
    ).toBe(false);
    expect(
      readBraveMode(new InMemorySettings({ user: { 'acadus.mcp.braveMode': 1 as never } })),
    ).toBe(false);
    expect(readBraveMode(undefined)).toBe(false);
    expect(
      readBraveMode({
        inspect: () => {
          throw new Error('unreadable');
        },
      }),
    ).toBe(false);
  });

  it('takes effect on the next read without a restart', async () => {
    const settings = new InMemorySettings();
    expect(readBraveMode(settings)).toBe(false);
    await settings.update('acadus.mcp.braveMode', true, 'user');
    expect(readBraveMode(settings)).toBe(true);
    await settings.update('acadus.mcp.braveMode', false, 'user');
    expect(readBraveMode(settings)).toBe(false);
  });
});
