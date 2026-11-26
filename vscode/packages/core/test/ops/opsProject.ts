import { TOOL_HANDLERS, type ServiceRegistration, type ToolHandlers } from '../../src';
import { registerGitServices } from '../../src/git';
import { registerGraphServices } from '../../src/graph';
import { registerGroundingServices } from '../../src/grounding';
import { registerLatexServices } from '../../src/latex';
import { registerManifestServices } from '../../src/manifest';
import { registerPythonServices } from '../../src/python';
import { registerRecordServices } from '../../src/records';
import { registerRunFormatServices } from '../../src/runformat';
import { registerStalenessServices } from '../../src/staleness';
import { sourceResources, type TestWorkspaceOptions } from '../../src/testing';
import { createToolboxEnv } from './helpers';

export const ROOT = '/project';

/**
 * A toolbox over an in-memory project with the real services of C1, C2 and C3 and the bundled resources.
 * `files` are project-relative. The manifest and the graph are not built until a test calls `graph.rebuild()`.
 */
export function opsProject(
  files: Record<string, string> = {},
  options: Omit<TestWorkspaceOptions, 'files' | 'root'> & {
    handlers?: ToolHandlers;
    extra?: ServiceRegistration[];
  } = {},
) {
  const { handlers = TOOL_HANDLERS, extra = [], ...rest } = options;
  const absolute: Record<string, string> = {};
  for (const [relative, content] of Object.entries(files))
    absolute[`${ROOT}/${relative}`] = content;
  const env = createToolboxEnv({
    ...rest,
    root: ROOT,
    files: absolute,
    handlers,
    platform: { resources: sourceResources(), ...rest.platform },
    extraRegistrations: [
      registerGitServices,
      registerRunFormatServices,
      registerRecordServices,
      registerManifestServices,
      registerGraphServices,
      registerStalenessServices,
      registerLatexServices,
      registerGroundingServices,
      registerPythonServices,
      ...extra,
    ],
  });
  return {
    ...env,
    abs: (relative: string) => `${ROOT}/${relative}`,
    /** Call a tool and parse its text as JSON when it is not an error. */
    async call(name: string, args: Record<string, unknown> = {}) {
      const outcome = await env.toolbox.call(name, args);
      return {
        ...outcome,
        json: outcome.isError ? undefined : parseJson(outcome.text),
      };
    },
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
