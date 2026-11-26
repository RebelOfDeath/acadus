import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import {
  TOOL_HANDLERS,
  Toolbox,
  TOOL_SPECS,
  createWorkspaceResolver,
  registerOpsServices,
} from '../../src';
import type { ServiceRegistration } from '../../src/contracts';
import { registerConfigServices } from '../../src/config';
import { createExecRegistration } from '../../src/exec';
import { registerGraphServices } from '../../src/graph';
import { registerGroundingServices } from '../../src/grounding';
import { registerLatexServices } from '../../src/latex';
import { registerManifestServices } from '../../src/manifest';
import { registerPropagationServices } from '../../src/propagation';
import { registerPythonServices } from '../../src/python';
import { registerStalenessServices } from '../../src/staleness';
import { registerAiServices } from '../../src/ai';
import { createExpHarness } from '../exp/support/harness';
import { expRegistrations } from '../exp/support/setup';

/** A temporary project with the real services of C1 to C5, the scripted acadus-exp, and a toolbox over them. */
export async function createExpStack(
  options: {
    registrations?: ServiceRegistration[];
    workspaceSettings?: Record<string, unknown>;
  } = {},
) {
  const h = await createExpHarness({
    registrations: [
      registerOpsServices,
      registerConfigServices,
      ...expRegistrations(),
      registerManifestServices,
      registerPythonServices,
      registerGraphServices,
      registerStalenessServices,
      registerGroundingServices,
      registerLatexServices,
      registerAiServices,
      registerPropagationServices,
      createExecRegistration(),
      ...(options.registrations ?? []),
    ],
    ...(options.workspaceSettings ? { workspaceSettings: options.workspaceSettings } : {}),
  });
  const state = { brave: false };
  const toolbox = new Toolbox({
    specs: TOOL_SPECS,
    handlers: TOOL_HANDLERS,
    resolver: createWorkspaceResolver(
      () => [h.workspace],
      () => undefined,
    ),
    braveMode: () => state.brave,
  });
  async function call(name: string, args: Record<string, unknown> = {}) {
    const outcome = await toolbox.call(name, args);
    let json: unknown;
    try {
      json = JSON.parse(outcome.text);
    } catch {
      json = undefined;
    }
    return { ...outcome, json };
  }
  async function writeProject(files: Record<string, string>) {
    for (const [rel, text] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(h.project.dir, rel)), { recursive: true });
      await h.write(rel, text);
    }
  }
  return { h, toolbox, state, call, writeProject };
}
