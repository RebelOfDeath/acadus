import { describe, expect, it } from 'vitest';
import {
  type AgentEngine,
  type AgentEngineRegistry,
  AgentEngineRegistryKey,
  type AcadusWorkspace,
  Emitter,
  type EngineStatus,
  toDisposable,
} from '@acadus/core';
import { createTestWorkspace } from '@acadus/core/testing';
import { LmEngineRegistrar, NO_LANGUAGE_MODEL_REASON } from '../../../src/lm/LmEngineRegistrar';
import { VSCODE_LM_ENGINE_ID, VsCodeLmEngine } from '../../../src/lm/VsCodeLmEngine';
import { FakePort } from './fakePort';

function fakeRegistry(): AgentEngineRegistry & {
  engines: Map<string, AgentEngine>;
  absent: Map<string, string>;
} {
  const engines = new Map<string, AgentEngine>();
  const absent = new Map<string, string>();
  return {
    engines,
    absent,
    markAbsent(id, reason) {
      absent.set(id, reason);
      return toDisposable(() => absent.delete(id));
    },
    absentReason: (id) => (engines.has(id) ? undefined : absent.get(id)),
    all: () => [...engines.values()],
    find: (id) => engines.get(id),
    ids: () => [...engines.keys()],
    register(engine) {
      if (engines.has(engine.id)) throw new Error(`duplicate ${engine.id}`);
      engines.set(engine.id, engine);
      return toDisposable(() => engines.delete(engine.id));
    },
    check: (): Promise<EngineStatus> => Promise.resolve({ available: false, detail: '' }),
  };
}

function workspaceWith(registry?: AgentEngineRegistry, root = '/p') {
  return createTestWorkspace({
    root,
    registrations: registry ? [(r) => r.register(AgentEngineRegistryKey, () => registry)] : [],
  }).workspace;
}

function setup(workspaces: AcadusWorkspace[]) {
  const port = new FakePort();
  const changed = new Emitter<unknown>();
  const registrar = new LmEngineRegistrar(port, new VsCodeLmEngine(port), {
    list: () => workspaces,
    onDidChange: changed.event,
  });
  return { port, changed, registrar, workspaces };
}

describe('LmEngineRegistrar', () => {
  it('registers the engine in every workspace while a model exists', async () => {
    const a = fakeRegistry();
    const b = fakeRegistry();
    const { registrar } = setup([workspaceWith(a, '/a'), workspaceWith(b, '/b')]);
    await registrar.refresh();
    expect(a.ids()).toEqual([VSCODE_LM_ENGINE_ID]);
    expect(b.ids()).toEqual([VSCODE_LM_ENGINE_ID]);
    expect(registrar.registeredCount).toBe(2);
  });

  it('registers nothing when no model exists and unregisters when the last one goes', async () => {
    const registry = fakeRegistry();
    const { registrar, port } = setup([workspaceWith(registry)]);
    port.models = [];
    await registrar.refresh();
    expect(registry.ids()).toEqual([]);
    port.models = [{ id: 'm', name: 'M', vendor: 'v', family: 'f' }];
    port.fireChanged();
    await registrar.refresh();
    expect(registry.ids()).toEqual([VSCODE_LM_ENGINE_ID]);
    port.models = [];
    port.fireChanged();
    await registrar.refresh();
    expect(registry.ids()).toEqual([]);
  });

  it('marks the engine absent with the reason while no model exists, and clears the mark when one appears', async () => {
    const registry = fakeRegistry();
    const { registrar, port } = setup([workspaceWith(registry)]);
    port.models = [];
    await registrar.refresh();
    expect(registry.absentReason(VSCODE_LM_ENGINE_ID)).toBe(NO_LANGUAGE_MODEL_REASON);
    expect(NO_LANGUAGE_MODEL_REASON).toMatch(/no language model is available/);
    expect(registry.ids()).toEqual([]);
    port.models = [{ id: 'm', name: 'M', vendor: 'v', family: 'f' }];
    port.fireChanged();
    await registrar.refresh();
    expect(registry.absent.size).toBe(0);
    expect(registry.ids()).toEqual([VSCODE_LM_ENGINE_ID]);
    port.models = [];
    port.fireChanged();
    await registrar.refresh();
    expect(registry.absentReason(VSCODE_LM_ENGINE_ID)).toBe(NO_LANGUAGE_MODEL_REASON);
    registrar.dispose();
    expect(registry.absent.size).toBe(0);
  });

  it('skips a workspace whose registry is not registered yet, silently', async () => {
    const { registrar } = setup([workspaceWith(undefined)]);
    await expect(registrar.refresh()).resolves.toBeUndefined();
    expect(registrar.registeredCount).toBe(0);
  });

  it('picks up a workspace that appears later', async () => {
    const registry = fakeRegistry();
    const workspaces: AcadusWorkspace[] = [];
    const { registrar, changed } = setup(workspaces);
    await registrar.refresh();
    workspaces.push(workspaceWith(registry));
    changed.fire(undefined);
    await registrar.refresh();
    expect(registry.ids()).toEqual([VSCODE_LM_ENGINE_ID]);
  });

  it('forgets a workspace that was disposed', async () => {
    const registry = fakeRegistry();
    const workspace = workspaceWith(registry);
    const { registrar, workspaces } = setup([workspace]);
    await registrar.refresh();
    workspaces.length = 0;
    await registrar.refresh();
    expect(registry.ids()).toEqual([]);
    expect(registrar.registeredCount).toBe(0);
  });

  it('leaves an engine with the same id from elsewhere alone', async () => {
    const registry = fakeRegistry();
    const other = { id: VSCODE_LM_ENGINE_ID } as AgentEngine;
    registry.engines.set(other.id, other);
    const { registrar } = setup([workspaceWith(registry)]);
    await registrar.refresh();
    expect(registry.find(VSCODE_LM_ENGINE_ID)).toBe(other);
    expect(registrar.registeredCount).toBe(0);
  });

  it('treats a failure to list models as none', async () => {
    const registry = fakeRegistry();
    const { registrar, port } = setup([workspaceWith(registry)]);
    port.listError = new Error('gone');
    await registrar.refresh();
    expect(registry.ids()).toEqual([]);
  });

  it('is not registered twice by two refreshes', async () => {
    const registry = fakeRegistry();
    const { registrar } = setup([workspaceWith(registry)]);
    await Promise.all([registrar.refresh(), registrar.refresh()]);
    expect(registry.ids()).toEqual([VSCODE_LM_ENGINE_ID]);
  });

  it('unregisters everything on dispose and ignores later events', async () => {
    const registry = fakeRegistry();
    const { registrar, port } = setup([workspaceWith(registry)]);
    await registrar.refresh();
    registrar.dispose();
    expect(registry.ids()).toEqual([]);
    port.fireChanged();
    await registrar.refresh();
    expect(registry.ids()).toEqual([]);
  });
});
