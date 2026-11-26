import { describe, expect, it } from 'vitest';
import {
  Toolbox,
  TOOL_SPECS,
  createWorkspaceResolver,
  registerOpsServices,
  type ToolHandlers,
} from '../../src';
import { createTestWorkspace } from '../../src/testing';

/** AGT-22: which project a call targets, over the whole toolbox with two open Acadus folders. */
describe('AGT-22 projectPath over several open folders', () => {
  const handlers: ToolHandlers = {
    acadus_status: async (ctx) => ({ root: ctx.workspace.root, name: ctx.workspace.name }),
  };
  function twoFolders() {
    const a = createTestWorkspace({ root: '/work/alpha', registrations: [registerOpsServices] });
    const b = createTestWorkspace({ root: '/work/beta', registrations: [registerOpsServices] });
    let active: string | undefined;
    const toolbox = new Toolbox({
      specs: TOOL_SPECS,
      handlers,
      resolver: createWorkspaceResolver(
        () => [a.workspace, b.workspace],
        () => active,
      ),
      braveMode: () => false,
    });
    return { toolbox, setActive: (file: string | undefined) => void (active = file) };
  }

  it('errors without projectPath and lists both folders', async () => {
    const { toolbox } = twoFolders();
    const out = await toolbox.call('acadus_status', {});
    expect(out.isError).toBe(true);
    expect(out.text).toContain('Several Acadus projects are open');
    expect(out.text).toContain('/work/alpha');
    expect(out.text).toContain('/work/beta');
    expect(out.text).toContain('Pass projectPath.');
  });

  it('acts on the folder that projectPath names, also for a path inside it', async () => {
    const { toolbox } = twoFolders();
    expect(
      JSON.parse((await toolbox.call('acadus_status', { projectPath: '/work/beta' })).text),
    ).toEqual({
      root: '/work/beta',
      name: 'beta',
    });
    expect(
      JSON.parse(
        (await toolbox.call('acadus_status', { projectPath: '/work/alpha/paper/main.tex' })).text,
      ),
    ).toMatchObject({ root: '/work/alpha' });
  });

  it('takes the folder of the active editor when no projectPath is given', async () => {
    const { toolbox, setActive } = twoFolders();
    setActive('/work/beta/scripts/train.py');
    expect(JSON.parse((await toolbox.call('acadus_status', {})).text)).toMatchObject({
      root: '/work/beta',
    });
  });

  it('refuses a relative projectPath and a path outside every folder', async () => {
    const { toolbox } = twoFolders();
    expect((await toolbox.call('acadus_status', { projectPath: 'beta' })).text).toContain(
      'projectPath must be an absolute path',
    );
    expect((await toolbox.call('acadus_status', { projectPath: '/work/gamma' })).text).toContain(
      "No open Acadus project contains '/work/gamma'",
    );
  });

  it('keeps the pending state of each folder apart', async () => {
    const a = createTestWorkspace({ root: '/work/alpha', registrations: [registerOpsServices] });
    const b = createTestWorkspace({ root: '/work/beta', registrations: [registerOpsServices] });
    const { McpSessionKey } = await import('../../src');
    a.workspace
      .get(McpSessionKey)
      .setOverleafConflicts([{ path: 'x.tex', localContent: 'a', remoteContent: 'b' }]);
    expect(b.workspace.get(McpSessionKey).overleafConflicts().size).toBe(0);
    expect(a.workspace.get(McpSessionKey).overleafConflicts().size).toBe(1);
  });
});
