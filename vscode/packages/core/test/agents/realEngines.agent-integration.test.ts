import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AgentEngineRegistryKey,
  AgentServiceKey,
  registerAgentServices,
  registerConfigServices,
} from '../../src';
import { NodeEnvironment, NodeFileSystem, NodeProcessRunner } from '../../src/node';
import { createTestWorkspace, sourceResources } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';

/**
 * Calls the real engines installed on this machine. It uses quota (Claude Code, Codex) or money (an
 * OpenAI-compatible endpoint), so it runs only with ACADUS_REAL_AGENT=1 and only through
 * `npm run test:agent-integration -w packages/core`. Engines that are not installed or not logged in skip
 * their case. The tests send one tiny prompt and keep the reply out of the output.
 */
const enabled = process.env['ACADUS_REAL_AGENT'] === '1';

describe.skipIf(!enabled)('real agent engines (ACADUS_REAL_AGENT=1)', () => {
  const projects = useTempProjects();

  // The only place that may reach a real model: lift the guard that every vitest config sets, for this file.
  let forbid: string | undefined;
  beforeAll(() => {
    forbid = process.env['ACADUS_FORBID_REAL_ENGINES'];
    delete process.env['ACADUS_FORBID_REAL_ENGINES'];
  });
  afterAll(() => {
    if (forbid !== undefined) process.env['ACADUS_FORBID_REAL_ENGINES'] = forbid;
  });

  async function workspace() {
    const project = await projects.create();
    const env = new NodeEnvironment();
    const { workspace: ws, platform } = createTestWorkspace({
      root: project.dir,
      platform: {
        fs: new NodeFileSystem(),
        process: new NodeProcessRunner(env),
        env,
        resources: sourceResources(),
      },
      registrations: [registerConfigServices, registerAgentServices],
    });
    return { ws, platform };
  }

  for (const id of ['claude-cli', 'codex-cli', 'openai-compatible']) {
    it(`${id}: check reports a status, and an available engine answers a one-word job`, async () => {
      const { ws, platform } = await workspace();
      const status = await ws.get(AgentEngineRegistryKey).check(id);
      expect(typeof status.detail).toBe('string');
      if (!status.available) {
        console.warn(`${id} is not available here: ${status.detail}`);
        return;
      }
      await platform.settings.update('acadus.agents.roles', { rewrite: { engine: id } }, 'user');
      const result = await ws.get(AgentServiceKey).run({
        role: 'rewrite',
        kind: 'completion',
        prompt: 'Reply with the single word OK and nothing else.',
        limits: { timeoutMs: 120_000, maxOutputTokens: 20 },
      });
      expect(result.status).toBe('succeeded');
      expect(result.text.trim().length).toBeGreaterThan(0);
    });
  }
});
