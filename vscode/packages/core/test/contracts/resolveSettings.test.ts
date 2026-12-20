import { describe, expect, it } from 'vitest';
import { resolveSettings, type SettingKey, type SettingValue, SETTINGS } from '../../src/contracts';

function resolve(overrides: { [K in SettingKey]?: SettingValue<K> } = {}) {
  return resolveSettings(
    <K extends SettingKey>(key: K) =>
      (key in overrides ? overrides[key] : SETTINGS[key].default) as SettingValue<K>,
  );
}

describe('resolveSettings', () => {
  it('equals the defaults when nothing is set', () => {
    const r = resolve();
    expect(r.runner).toBe('acadus-exp');
    expect(r.claudeCliExecutable).toBe('claude');
    expect(r.codexExecutable).toBe('codex');
    expect(r.knowledgeBaseExecutable).toBe('acadus-kb');
    expect(r.knowledgeBaseBudgetUsd).toBe(5);
    expect(r.implementationMaxCostUsd).toBe(10);
    expect(r.implementationTimeoutMinutes).toBe(60);
    expect(r.agentDefaultEngine).toBe('claude-cli');
    expect(r.agentRoles).toEqual({});
    expect(r.manuscriptRoot).toBe('paper/');
    expect(r.generatedValuesPath).toBe('acadus-values.tex');
    expect(r.executionTimeoutSeconds).toBe(300);
  });

  it('falls back for blank paths: an empty codex path resolves to codex', () => {
    const r = resolve({
      'acadus.agents.codex.executablePath': '   ',
      'acadus.agents.claudeCli.executablePath': '',
      'acadus.knowledgeBase.executablePath': ' ',
    });
    expect(r.codexExecutable).toBe('codex');
    expect(r.claudeCliExecutable).toBe('claude');
    expect(r.knowledgeBaseExecutable).toBe('acadus-kb');
  });

  it('trims paths it keeps', () => {
    expect(resolve({ 'acadus.agents.codex.executablePath': ' /opt/codex ' }).codexExecutable).toBe(
      '/opt/codex',
    );
    expect(
      resolve({ 'acadus.latex.generatedValuesPath': ' out/values.tex ' }).generatedValuesPath,
    ).toBe('out/values.tex');
    expect(resolve({ 'acadus.manuscript.root': '  ' }).manuscriptRoot).toBe('paper/');
  });

  it('reads a budget or cost that is not above 0 as the default', () => {
    expect(resolve({ 'acadus.knowledgeBase.budgetUsd': 0 }).knowledgeBaseBudgetUsd).toBe(5);
    expect(resolve({ 'acadus.knowledgeBase.budgetUsd': -3 }).knowledgeBaseBudgetUsd).toBe(5);
    expect(resolve({ 'acadus.knowledgeBase.budgetUsd': Number.NaN }).knowledgeBaseBudgetUsd).toBe(
      5,
    );
    expect(resolve({ 'acadus.knowledgeBase.budgetUsd': 2.5 }).knowledgeBaseBudgetUsd).toBe(2.5);
    expect(resolve({ 'acadus.implementation.maxCostUsd': 0 }).implementationMaxCostUsd).toBe(10);
  });

  it('keeps timeouts at 1 or more', () => {
    expect(
      resolve({ 'acadus.implementation.timeoutMinutes': 0 }).implementationTimeoutMinutes,
    ).toBe(1);
    expect(resolve({ 'acadus.execution.timeoutSeconds': -9 }).executionTimeoutSeconds).toBe(1);
    expect(resolve({ 'acadus.execution.timeoutSeconds': 12.9 }).executionTimeoutSeconds).toBe(12);
  });

  it('uses the folder runner, else the default, else acadus-exp for an unknown name', () => {
    expect(resolve({ 'acadus.runner.default': 'built-in' }).runner).toBe('built-in');
    expect(
      resolve({ 'acadus.runner.default': 'built-in', 'acadus.runner.kind': 'acadus-exp' }).runner,
    ).toBe('acadus-exp');
    expect(resolve({ 'acadus.runner.kind': 'built-in' }).runner).toBe('built-in');
    expect(resolve({ 'acadus.runner.kind': 'docker' as never }).runner).toBe('acadus-exp');
  });

  it('keeps only the roles that name an engine or a model, trimmed', () => {
    const r = resolve({
      'acadus.agents.roles': {
        rewrite: { engine: ' codex-cli ' },
        plan: { engine: '  ', model: '' },
        implement: { model: 'gpt-x' },
      },
    });
    expect(r.agentRoles).toEqual({
      rewrite: { engine: 'codex-cli', model: '' },
      implement: { engine: '', model: 'gpt-x' },
    });
  });

  it('falls back to claude-cli for a blank default engine', () => {
    expect(resolve({ 'acadus.agents.defaultEngine': ' ' as never }).agentDefaultEngine).toBe(
      'claude-cli',
    );
  });
});
