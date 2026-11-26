import { describe, expect, it, vi } from 'vitest';
import { failedCompileResult, type Prompts } from '@acadus/core';
import { RecordingLogger } from '@acadus/core/testing';
import { Notifications } from '../../../src/notifications';

/**
 * Audit B, sub-auditor xc1. XC-15 says one compile result replaces the previous one. A VS Code message that nobody
 * answers never settles (checked in a real window: a toast that hid itself had not resolved after a minute), so the
 * `compileNoticeOpen` flag stays set and every later result is only logged. After a failed compile that the person
 * did not dismiss, the success of the next compile is never shown.
 */
describe('XC-15 compile result notifications', () => {
  it.fails(
    'XC-15 a later compile result is shown although the earlier notification was never answered',
    async () => {
      const notify = vi.fn(() => new Promise<undefined>(() => {}));
      const notifications = new Notifications({
        prompts: { notify } as unknown as Prompts,
        runCommand: () => Promise.resolve(undefined),
        openFile: () => Promise.resolve(),
        log: new RecordingLogger(),
      });
      void notifications.compileResult(
        failedCompileResult('! Undefined control sequence.\nl.3 \\foo'),
        {
          pdfPath: null,
          logPath: null,
        },
      );
      const success = {
        exitCode: 0,
        logEntries: [],
        stdout: 'Output written on main.pdf',
        stderr: '',
        durationMs: 5,
      };
      void notifications.compileResult(success, { pdfPath: '/p/main.pdf', logPath: null });
      await Promise.resolve();
      expect(notify).toHaveBeenCalledTimes(2);
    },
  );
});
