import { mkdir, readFile, readdir } from 'node:fs/promises';
import { AgentServiceKey, type AgentJob, type AgentRoleName } from '../../../src';
import { LOAD_SAFE } from '../claudecli/harness';
import { CodexCliEngine } from '../../../src/agents/codexcli/CodexCliEngine';
import { createAgentRegistration } from '../../../src/agents/register';
import { registerConfigServices } from '../../../src/config/register';
import { NodeEnvironment, NodeFileSystem, NodeProcessRunner } from '../../../src/node';
import {
  createTestWorkspace,
  sourceResources,
  writeFakeCli,
  type FakeCliSpec,
  type TempProject,
} from '../../../src/testing';

/** These tests run an engine against a stand-in program or a local server, never a real model. */
const STAND_IN = { allowRealEngines: true };

/**
 * A workspace on a real temporary folder and the real process runner, with only the codex engine
 * installed. Scratch directories of the engine go to `<project>/tmp`, so a test can list what is left.
 */
export async function codexWorkspace(
  project: TempProject,
  rows: Partial<Record<AgentRoleName, string>> = {},
) {
  const tempDir = project.resolve('tmp');
  await mkdir(tempDir, { recursive: true });
  const env = new NodeEnvironment({ homeDir: project.resolve('home') });
  const { workspace, platform } = createTestWorkspace({
    root: project.dir,
    platform: {
      fs: new NodeFileSystem({ tempDir }),
      process: new NodeProcessRunner(env),
      env,
      resources: sourceResources(),
    },
    registrations: [
      registerConfigServices,
      createAgentRegistration({
        engines: (ws) => [new CodexCliEngine(ws, LOAD_SAFE)],
        service: STAND_IN,
      }),
    ],
  });
  const roles: Record<string, { engine: string }> = {};
  for (const [role, engine] of Object.entries(rows)) roles[role] = { engine };
  void platform.settings.update('acadus.agents.roles', roles, 'user');
  return {
    workspace,
    platform,
    agents: workspace.get(AgentServiceKey),
    scratchDirs: async () =>
      (await readdir(tempDir)).filter((name) => name.startsWith('acadus-codex-')),
  };
}

export function fakeCodex(project: TempProject, spec: FakeCliSpec) {
  return writeFakeCli(project.resolve('bin'), 'codex', spec);
}

export const event = (value: unknown): string => JSON.stringify(value);

/** A stream the real `codex exec --json` prints for a job that ends well. */
export function jsonl(...events: unknown[]): string {
  return events.map(event).join('\n') + '\n';
}

export const message = (text: string, id = 'a') => ({
  type: 'item.completed',
  item: { id, type: 'agent_message', text },
});
export const turnCompleted = (usage: Record<string, number> = {}) => ({
  type: 'turn.completed',
  usage,
});

export function completionJob(executable: string, overrides: Partial<AgentJob> = {}): AgentJob {
  return {
    role: 'rewrite',
    kind: 'completion',
    prompt: 'hi',
    systemPrompt: 'SYS',
    executable,
    ...overrides,
  };
}

export async function readText(file: string): Promise<string> {
  return readFile(file, 'utf8');
}
