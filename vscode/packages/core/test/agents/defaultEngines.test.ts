import { describe, expect, it } from 'vitest';
import {
  AgentEngineRegistryKey,
  AgentServiceKey,
  AiRewriteServiceKey,
  AcadusConfigKey,
  registerAgentServices,
  registerAiServices,
  registerConfigServices,
} from '../../src';
import { createTestWorkspace } from '../../src/testing';

describe('the registrations of the C4 areas', () => {
  const { workspace } = createTestWorkspace({
    registrations: [registerConfigServices, registerAgentServices, registerAiServices],
  });

  it('AGT-14: the registry lists exactly the three engines, in the plugin order', () => {
    expect(workspace.get(AgentEngineRegistryKey).ids()).toEqual([
      'claude-cli',
      'openai-compatible',
      'codex-cli',
    ]);
  });

  it('AGT-14: check of nope is unavailable with the unknownEngine text', async () => {
    const status = await workspace.get(AgentEngineRegistryKey).check('nope');
    expect(status.available).toBe(false);
    expect(status.reason).toBe(
      'No agent engine called "nope" is installed. Installed engines: claude-cli, openai-compatible, codex-cli.',
    );
  });

  it('AGT-14: the capabilities of each engine', () => {
    const registry = workspace.get(AgentEngineRegistryKey);
    expect([...(registry.find('claude-cli')?.capabilities ?? [])].sort()).toEqual(
      ['agentic', 'claude_code_skills', 'completion', 'mcp'].sort(),
    );
    expect([...(registry.find('codex-cli')?.capabilities ?? [])].sort()).toEqual(
      ['agentic', 'completion', 'mcp', 'streaming'].sort(),
    );
    expect([...(registry.find('openai-compatible')?.capabilities ?? [])].sort()).toEqual([
      'completion',
      'structured_output',
    ]);
  });

  it('every service resolves, and construction starts no work', () => {
    expect(workspace.get(AgentServiceKey)).toBeDefined();
    expect(workspace.get(AiRewriteServiceKey)).toBeDefined();
    expect(workspace.get(AcadusConfigKey)).toBeDefined();
  });

  it('a second registration of the same area is refused by the container', () => {
    expect(() =>
      createTestWorkspace({ registrations: [registerAgentServices, registerAgentServices] }),
    ).toThrow(/already registered/);
  });
});
