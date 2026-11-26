import {
  createWorkspaceResolver,
  type AcadusWorkspace,
  type ServiceRegistration,
  type ToolHandlers,
  Toolbox,
  TOOL_SPECS,
  registerOpsServices,
} from '../../src';
import { createTestWorkspace, type TestWorkspaceOptions } from '../../src/testing';

/** A toolbox over one test workspace, with brave mode switchable from the test. */
export function createToolboxEnv(
  options: TestWorkspaceOptions & {
    handlers?: ToolHandlers;
    extraRegistrations?: ServiceRegistration[];
  } = {},
) {
  const { handlers = {}, extraRegistrations = [], ...rest } = options;
  const env = createTestWorkspace({
    ...rest,
    registrations: [registerOpsServices, ...extraRegistrations, ...(rest.registrations ?? [])],
  });
  const state = { brave: false };
  const workspaces: AcadusWorkspace[] = [env.workspace];
  const resolver = createWorkspaceResolver(
    () => workspaces,
    () => undefined,
  );
  const toolbox = new Toolbox({
    specs: TOOL_SPECS,
    handlers,
    resolver,
    braveMode: () => state.brave,
  });
  return { ...env, toolbox, state, workspaces };
}
