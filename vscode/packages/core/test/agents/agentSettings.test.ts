import { describe, expect, it } from 'vitest';
import {
  AgentRole,
  agentRoleRows,
  agentRolesToSave,
  engineChoices,
  enginePathSetting,
  resolveSettings,
} from '../../src';
import { InMemorySettings } from '../../src/testing';

describe('agent settings model (AgentSettingsPanelTest, logic part; SET-06)', () => {
  it('testEnginePickersListTheInstalledEnginesAndEachEngineHasACheckButton', () => {
    const installed = ['claude-cli', 'openai-compatible', 'codex-cli'];
    expect(engineChoices(installed, 'claude-cli')).toEqual(installed);
    expect(engineChoices(installed, '')).toEqual(installed);
    expect(engineChoices(installed, undefined)).toEqual(installed);
  });

  it('testASavedEngineThatIsNotInstalledStaysSelectable', () => {
    expect(engineChoices(['claude-cli'], 'retired-engine')).toEqual([
      'claude-cli',
      'retired-engine',
    ]);
    expect(engineChoices(['claude-cli'], '  retired-engine ')).toEqual([
      'claude-cli',
      'retired-engine',
    ]);
  });

  it('testExecutablePathsOfTheCliEnginesAreFields', () => {
    expect(enginePathSetting('claude-cli')).toBe('acadus.agents.claudeCli.executablePath');
    expect(enginePathSetting('codex-cli')).toBe('acadus.agents.codex.executablePath');
    expect(enginePathSetting('openai-compatible')).toBeUndefined();
    const settings = new InMemorySettings({
      user: { 'acadus.agents.codex.executablePath': '/opt/codex/bin/codex' },
    });
    expect(settings.get('acadus.agents.codex.executablePath')).toBe('/opt/codex/bin/codex');
    expect(settings.get('acadus.agents.claudeCli.executablePath')).toBe('claude');
  });

  it('a blank codex path and a blank default engine resolve to the plugin defaults', () => {
    const settings = new InMemorySettings({
      user: {
        'acadus.agents.codex.executablePath': '   ',
        'acadus.agents.claudeCli.executablePath': '',
      },
    });
    const resolved = resolveSettings((key) => settings.get(key));
    expect(resolved.codexExecutable).toBe('codex');
    expect(resolved.claudeCliExecutable).toBe('claude');
    expect(resolved.agentDefaultEngine).toBe('claude-cli');
  });

  it('testSavedRowsDropEmptyRowsAndRoundTrip', async () => {
    const saved = agentRolesToSave({
      [AgentRole.REWRITE]: { engine: 'claude-cli', model: 'm' },
      [AgentRole.PLAN]: { engine: '', model: '' },
      [AgentRole.IMPLEMENT]: { engine: '', model: '  big ' },
    });
    expect(Object.keys(saved).sort()).toEqual(['implement', 'rewrite']);
    const settings = new InMemorySettings();
    await settings.update('acadus.agents.roles', saved, 'user');
    const rows = agentRoleRows(settings);
    expect(rows['rewrite']).toEqual({ engine: 'claude-cli', model: 'm' });
    expect(rows['plan']).toEqual({ engine: '', model: '' });
    expect(rows['implement']).toEqual({ engine: '', model: 'big' });
    expect(Object.keys(rows).sort()).toEqual([...AgentRole.ALL].sort());
    expect(Object.keys(settings.get('acadus.agents.roles'))).toHaveLength(2);
  });

  it('rows with whitespace only are dropped, and unknown roles are not saved', () => {
    expect(
      agentRolesToSave({ plan: { engine: ' ', model: '\t' }, ghost: { engine: 'x' } }),
    ).toEqual({});
  });

  it('a role row can name an engine only or a model only', () => {
    expect(agentRolesToSave({ plan: { engine: 'codex-cli' } })).toEqual({
      plan: { engine: 'codex-cli', model: '' },
    });
  });
});
