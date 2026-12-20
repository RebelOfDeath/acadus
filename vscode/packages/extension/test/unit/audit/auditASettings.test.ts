import { describe, expect, it } from 'vitest';
import { openKnowledgeBase } from '../../../src/kb/flows';
import { kbWorkspace, recordedEnvironment } from '../kb/support';

/**
 * Findings of audit A for the settings area (docs/audit/audit-a.md). Each test is marked `it.fails` and
 * names the parity item; when the gap is closed the test starts passing and vitest reports it, so the marker
 * is then replaced by `it`.
 */
describe('audit A: settings', () => {
  it.fails(
    'SET-14: Open Knowledge Base with a command connection and an empty command prefix names the prefix',
    async () => {
      const t = await kbWorkspace();
      await t.settings.update('acadus.knowledgeBase.connection', 'command', 'workspace');
      const env = recordedEnvironment(t.workspace);
      await openKnowledgeBase(env);
      const shown = JSON.stringify(t.prompts.callsOf('notify').map((call) => call.args));
      // Kotlin: "A command connection needs the command prefix, for example docker exec -i NAME."
      expect(shown).toMatch(/command prefix/i);
      expect(shown).not.toMatch(/is not installed/i);
    },
  );

  it.fails(
    'SET-14: a server connection with a plain http address that is not localhost is reported when Open runs',
    async () => {
      const t = await kbWorkspace();
      await t.settings.update('acadus.knowledgeBase.connection', 'server', 'workspace');
      await t.settings.update(
        'acadus.knowledgeBase.serverUrl',
        'http://kb.example.org',
        'workspace',
      );
      await t.settings.update('acadus.knowledgeBase.serverSlug', 'x', 'workspace');
      const env = recordedEnvironment(t.workspace);
      await openKnowledgeBase(env);
      const shown = JSON.stringify(t.prompts.callsOf('notify').map((call) => call.args));
      // Kotlin: KbServers.problem: "A token must not travel over plain http; ..."
      expect(env.tabs).toEqual([]);
      expect(shown).toMatch(/plain http/i);
    },
  );
});
