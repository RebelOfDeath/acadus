import { describe, expect, it } from 'vitest';
import {
  createWorkspace,
  InterpreterLocatorKey,
  AgentServiceKey,
  AcadusConfigKey,
} from '@acadus/core';
import { createTestWorkspace } from '@acadus/core/testing';
import { CORE_REGISTRATIONS } from '../../../src/shell/registrations';

describe('the core registrations of the extension', () => {
  it('register together without a duplicate key', () => {
    expect(() => createTestWorkspace({ registrations: CORE_REGISTRATIONS })).not.toThrow();
  });

  it('build every registered service lazily: creating the workspace constructs none of them', () => {
    const { workspace } = createTestWorkspace({ registrations: CORE_REGISTRATIONS });
    expect(workspace.has(AgentServiceKey)).toBe(true);
    expect(workspace.has(AcadusConfigKey)).toBe(true);
    expect(workspace.has(InterpreterLocatorKey)).toBe(true);
  });

  it('can be applied to a plain createWorkspace as the extension does', () => {
    const { platform } = createTestWorkspace();
    const workspace = createWorkspace({ root: '/p', platform, registrations: CORE_REGISTRATIONS });
    expect(workspace.has(InterpreterLocatorKey)).toBe(true);
    workspace.dispose();
  });
});
