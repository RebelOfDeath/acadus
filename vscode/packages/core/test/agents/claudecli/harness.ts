import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { AgentServiceKey, type AgentJob, type AgentRoleName } from '../../../src';
import { createAgentRegistration } from '../../../src/agents/register';
import { registerConfigServices } from '../../../src/config/register';
import { NodeEnvironment, NodeFileSystem, NodeProcessRunner } from '../../../src/node';
import {
  createTestWorkspace,
  sourceResources,
  type FakeCliSpec,
  type TempProject,
  writeFakeCli,
} from '../../../src/testing';
import { ClaudeCliEngine } from '../../../src/agents/claudecli/ClaudeCliEngine';

/** These tests run an engine against a stand-in program or a local server, never a real model. */
const STAND_IN = { allowRealEngines: true };

/**
 * Engine options for tests that run a stand-in program: the version, probe and login steps have timeouts of 5 to
 * 60 s in production, which a loaded machine can exceed just by starting node. A test that checks a timeout
 * overrides the one it checks.
 */
export const LOAD_SAFE = {
  versionTimeoutMs: 120_000,
  probeTimeoutMs: 120_000,
  loginTimeoutMs: 120_000,
} as const;

/** A workspace on a real temporary folder and the real process runner, with only the claude engine installed. */
export function claudeWorkspace(
  project: TempProject,
  rows: Partial<Record<AgentRoleName, string>> = {},
) {
  const env = new NodeEnvironment({ homeDir: project.resolve('home') });
  const engines: ClaudeCliEngine[] = [];
  const { workspace, platform } = createTestWorkspace({
    root: project.dir,
    platform: {
      fs: new NodeFileSystem(),
      process: new NodeProcessRunner(env),
      env,
      resources: sourceResources(),
    },
    registrations: [
      registerConfigServices,
      createAgentRegistration({
        service: STAND_IN,
        engines: (ws) => {
          const engine = new ClaudeCliEngine(ws, LOAD_SAFE);
          engines.push(engine);
          return [engine];
        },
      }),
    ],
  });
  const roles: Record<string, { engine: string }> = {};
  for (const [role, engine] of Object.entries(rows)) roles[role] = { engine };
  void platform.settings.update('acadus.agents.roles', roles, 'user');
  return { workspace, platform, agents: workspace.get(AgentServiceKey), engines };
}

export async function fakeClaude(project: TempProject, spec: FakeCliSpec, name = 'claude') {
  return writeFakeCli(project.resolve('bin'), name, spec);
}

/** Script body for a program that answers `--version` and otherwise prints the spec's stdout. */
export function versionThenProbe(version: string): string {
  return `if (args[0] === '--version') { process.stdout.write(${JSON.stringify(version + '\n')}); process.exit(0); }`;
}

/** Script body for a program that records the pid of a child it leaves running, then waits. */
export function sleepingBody(pidFile: string): string {
  return `
const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));
setInterval(() => {}, 1000);
`;
}

export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function waitUntil(
  message: string,
  condition: () => boolean | Promise<boolean>,
  timeoutMs = 90_000,
) {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline)
      throw new Error(`gave up after ${timeoutMs}ms waiting for: ${message}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

export async function readPid(file: string): Promise<number> {
  let text = '';
  await waitUntil('the pid file', async () => {
    try {
      text = (await readFile(file, 'utf8')).trim();
    } catch {
      return false;
    }
    return text !== '';
  });
  return Number(text);
}

export function completionJob(executable: string, overrides: Partial<AgentJob> = {}): AgentJob {
  return { role: 'rewrite', kind: 'completion', prompt: 'hi', executable, ...overrides };
}

export { path };
