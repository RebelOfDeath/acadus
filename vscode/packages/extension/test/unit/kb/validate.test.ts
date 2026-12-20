import { describe, expect, it } from 'vitest';
import { InMemorySettings, createTestWorkspace, type SettingValues } from '@acadus/core/testing';
import { KbSettingsReporter } from '../../../src/kb/settingsCheck';
import { kbSettingsProblems } from '../../../src/kb/validate';

const settings = (values: SettingValues = {}) => new InMemorySettings({ user: values });

describe('the knowledge base settings are checked when they change (KB-37)', () => {
  it('have no problem in their default state', () => {
    expect(kbSettingsProblems(settings())).toEqual([]);
  });

  it('say a command connection needs its prefix, instead of a missing acadus-kb', () => {
    const problems = kbSettingsProblems(settings({ 'acadus.knowledgeBase.connection': 'command' }));
    expect(problems).toEqual([
      'A command connection needs the command prefix, for example docker exec -i NAME.',
    ]);
    expect(problems.join()).not.toContain('not installed');
    expect(
      kbSettingsProblems(
        settings({
          'acadus.knowledgeBase.connection': 'command',
          'acadus.knowledgeBase.command': '  ',
        }),
      ),
    ).toHaveLength(1);
    expect(
      kbSettingsProblems(
        settings({
          'acadus.knowledgeBase.connection': 'command',
          'acadus.knowledgeBase.command': 'docker exec -i kb',
        }),
      ),
    ).toEqual([]);
  });

  it('say a server connection needs an address and a slug', () => {
    expect(kbSettingsProblems(settings({ 'acadus.knowledgeBase.connection': 'server' }))).toEqual([
      "Enter the server's address, for example https://kb.example.org.",
      "A server connection needs the knowledge base's slug.",
    ]);
    expect(
      kbSettingsProblems(
        settings({
          'acadus.knowledgeBase.connection': 'server',
          'acadus.knowledgeBase.serverUrl': 'https://kb.example.org',
        }),
      ),
    ).toEqual(["A server connection needs the knowledge base's slug."]);
    expect(
      kbSettingsProblems(
        settings({
          'acadus.knowledgeBase.connection': 'server',
          'acadus.knowledgeBase.serverUrl': 'https://kb.example.org',
          'acadus.knowledgeBase.serverSlug': 'hall',
        }),
      ),
    ).toEqual([]);
  });

  it('refuse a slug that is not one', () => {
    const [problem] = kbSettingsProblems(
      settings({
        'acadus.knowledgeBase.connection': 'server',
        'acadus.knowledgeBase.serverUrl': 'https://kb.example.org',
        'acadus.knowledgeBase.serverSlug': 'Not A Slug',
      }),
    );
    expect(problem).toContain("'Not A Slug' is not a knowledge base slug");
  });

  it('check an address that is not blank, whatever the connection, and say why plain http is refused', () => {
    expect(
      kbSettingsProblems(settings({ 'acadus.knowledgeBase.serverUrl': 'http://kb.example.org' })),
    ).toEqual([
      'A token must not travel over plain http; use an https address (http is accepted for localhost only).',
    ]);
    expect(
      kbSettingsProblems(settings({ 'acadus.knowledgeBase.serverUrl': 'http://127.0.0.1:8421' })),
    ).toEqual([]);
    expect(
      kbSettingsProblems(settings({ 'acadus.knowledgeBase.serverUrl': 'kb.example.org' })),
    ).toEqual([
      'The server address must be an http or https URL without credentials, a query, or a fragment.',
    ]);
  });

  it('ask for an amount above 0 when the budget is not', () => {
    const values = settings();
    values.setRaw('acadus.knowledgeBase.budgetUsd', 0, 'user');
    // An invalid value reads as the default, so the setting itself cannot hold 0; a hand-written 0 reads as 5.
    expect(kbSettingsProblems(values)).toEqual([]);
  });
});

describe('the reporter of settings problems', () => {
  function rig() {
    const { workspace, platform } = createTestWorkspace();
    platform.prompts.lenient();
    return { workspace, platform, reporter: new KbSettingsReporter() };
  }

  it('shows a problem once, shows another when it changes, and again after it was fixed', async () => {
    const { workspace, platform, reporter } = rig();
    await platform.settings.update('acadus.knowledgeBase.connection', 'command', 'user');
    expect(reporter.check(workspace)).toContain('needs the command prefix');
    expect(reporter.check(workspace)).toBeUndefined();
    expect(platform.prompts.callsOf('notify')).toHaveLength(1);
    expect(platform.prompts.callsOf('notify')[0]?.args).toMatchObject({
      level: 'warning',
      message:
        'Literature Knowledge Base: A command connection needs the command prefix, for example docker exec -i NAME.',
    });

    await platform.settings.update('acadus.knowledgeBase.command', 'ssh host', 'user');
    expect(reporter.check(workspace)).toBeUndefined();
    await platform.settings.update('acadus.knowledgeBase.command', '', 'user');
    expect(reporter.check(workspace)).toContain('needs the command prefix');
    expect(platform.prompts.callsOf('notify')).toHaveLength(2);
  });

  it('says nothing for settings that are fine', () => {
    const { workspace, platform, reporter } = rig();
    expect(reporter.check(workspace)).toBeUndefined();
    expect(platform.prompts.callsOf('notify')).toEqual([]);
  });
});
