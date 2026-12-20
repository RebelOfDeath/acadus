import { describe, expect, it } from 'vitest';
import {
  AgentEngineRegistryKey,
  type AgentEngine,
  type EngineStatus,
  type ServiceRegistration,
} from '@acadus/core';
import { createTestWorkspace } from '@acadus/core/testing';
import {
  checkAgentEngine,
  engineExecutable,
  engineIds,
  validateLatexToolchain,
} from '../../../src/checks/checks';

describe('validateLatexToolchain', () => {
  it('reports the version of the engine that was found', async () => {
    const { workspace, platform } = createTestWorkspace();
    platform.process.provide('latexmk');
    platform.process.when(['latexmk', '--version'], {
      stdout: 'Latexmk, John Collins, version: 4.86\n',
    });
    expect(await validateLatexToolchain(workspace)).toEqual({
      level: 'info',
      message: 'LaTeX toolchain check',
      detail: 'Found: Latexmk, John Collins, version: 4.86',
    });
  });

  it('says it was not found and offers the install page', async () => {
    const { workspace } = createTestWorkspace();
    const notice = await validateLatexToolchain(workspace);
    expect(notice.level).toBe('warning');
    expect(notice.detail).toMatch(/^Not found on PATH\. latexmk not found on PATH/);
    expect(notice.actions).toEqual([{ id: 'install-toolchain', label: 'Install LaTeX…' }]);
  });

  it('checks the engine that the setting names', async () => {
    const { workspace, platform } = createTestWorkspace();
    await platform.settings.update('acadus.latex.engine', 'xelatex', 'user');
    platform.process.provide('xelatex');
    platform.process.when(['xelatex', '--version'], { stdout: 'XeTeX 3.14\n' });
    expect((await validateLatexToolchain(workspace)).detail).toBe('Found: XeTeX 3.14');
  });
});

function fakeEngine(
  id: string,
  status: EngineStatus,
  seen: (string | null | undefined)[],
): AgentEngine {
  return {
    id,
    capabilities: new Set(),
    check: (executable) => {
      seen.push(executable);
      return Promise.resolve(status);
    },
    submit: () => {
      throw new Error('not used');
    },
  };
}

function withEngines(seen: (string | null | undefined)[]): ServiceRegistration {
  const engines = [
    fakeEngine('claude-cli', { available: true, detail: 'claude 2.0, headless call ok' }, seen),
    fakeEngine(
      'codex-cli',
      { available: false, reason: 'missing', detail: 'codex not found on PATH' },
      seen,
    ),
    fakeEngine('openai-compatible', { available: true, detail: 'endpoint set' }, seen),
  ];
  return (registry) =>
    registry.register(AgentEngineRegistryKey, () => ({
      all: () => engines,
      find: (id) => engines.find((e) => e.id === id),
      ids: () => engines.map((e) => e.id),
      register: () => ({ dispose() {} }),
      markAbsent: () => ({ dispose() {} }),
      absentReason: () => undefined,
      check: (id, executable) => {
        const engine = engines.find((e) => e.id === id);
        return engine
          ? engine.check(executable)
          : Promise.resolve({ available: false, detail: `Unknown engine ${id}` });
      },
    }));
}

describe('checkAgentEngine', () => {
  it('lists the installed engines', () => {
    const { workspace } = createTestWorkspace({ registrations: [withEngines([])] });
    expect(engineIds(workspace)).toEqual(['claude-cli', 'codex-cli', 'openai-compatible']);
  });

  it('shows an available engine as information with its detail', async () => {
    const seen: (string | null | undefined)[] = [];
    const { workspace } = createTestWorkspace({ registrations: [withEngines(seen)] });
    expect(await checkAgentEngine(workspace, 'claude-cli')).toEqual({
      level: 'info',
      message: 'Engine claude-cli: available',
      detail: 'claude 2.0, headless call ok',
    });
    expect(seen).toEqual(['claude']);
  });

  it('shows an engine that cannot run as a warning with the settings action, using the configured program', async () => {
    const seen: (string | null | undefined)[] = [];
    const { workspace, platform } = createTestWorkspace({ registrations: [withEngines(seen)] });
    await platform.settings.update('acadus.agents.codex.executablePath', '/opt/codex', 'user');
    const notice = await checkAgentEngine(workspace, 'codex-cli');
    expect(notice.level).toBe('warning');
    expect(notice.message).toBe('Engine codex-cli: not available');
    expect(notice.actions).toEqual([{ id: 'open-settings', label: 'Open Acadus Settings' }]);
    expect(seen).toEqual(['/opt/codex']);
  });
});

describe('engineExecutable', () => {
  it('reads the Claude and Codex paths with their fallbacks and has none for other engines', async () => {
    const { workspace, platform } = createTestWorkspace();
    expect(engineExecutable(workspace, 'claude-cli')).toBe('claude');
    expect(engineExecutable(workspace, 'codex-cli')).toBe('codex');
    await platform.settings.update('acadus.agents.claudeCli.executablePath', '  ', 'user');
    expect(engineExecutable(workspace, 'claude-cli')).toBe('claude');
    expect(engineExecutable(workspace, 'openai-compatible')).toBeNull();
  });
});
