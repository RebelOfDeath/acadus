import { describe, expect, it } from 'vitest';
import { createTestWorkspace } from '@acadus/core/testing';
import { runCheck } from '../../../src/checks/handlers';
import { testZoteroConnection } from '../../../src/checks/checks';
import type { AcadusShell } from '../../../src/shell/AcadusShell';

describe('check handlers', () => {
  it('shows the error that a check threw, not a message about the build', async () => {
    // No references services are registered, so the Zotero check throws when it asks for its adapter.
    const { workspace } = createTestWorkspace();
    const notices: { level: string; message: string; detail?: string }[] = [];
    const shell = {
      platform: {
        prompts: {
          withProgress: async (_options: unknown, task: () => Promise<unknown>) => await task(),
          notify: async (notice: { level: string; message: string; detail?: string }) => {
            notices.push(notice);
            return undefined;
          },
        },
      },
    } as unknown as AcadusShell;

    await runCheck(shell, workspace, 'Test Zotero Connection', testZoteroConnection);

    expect(notices).toHaveLength(1);
    expect(notices[0]?.level).toBe('error');
    expect(notices[0]?.message).toBe('Acadus: Test Zotero Connection failed.');
    expect(notices[0]?.detail).toBeTruthy();
    expect(JSON.stringify(notices[0])).not.toContain('not available in this build');
  });
});
