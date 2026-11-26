import { describe, expect, it } from 'vitest';
import {
  ImplementationKbKey,
  InterpreterLocatorKey,
  ManifestReaderKey,
  SmokeBackendsKey,
  AgentServiceKey,
  AcadusConfigKey,
  type ServiceKey,
  type ServiceRegistration,
} from '@acadus/core';
import { createTestWorkspace } from '@acadus/core/testing';
import { CORE_REGISTRATIONS } from '../../../src/shell/registrations';

/** The keys that a list of registrations registers, in order. */
function keysOf(registrations: readonly ServiceRegistration[]): string[] {
  const keys: string[] = [];
  for (const registration of registrations) {
    registration({ register: (key: ServiceKey<unknown>) => void keys.push(key.id) });
  }
  return keys;
}

/**
 * Services that the shell does not register because another workstream has not landed yet (C5 and C6 own the
 * knowledge base and the smoke run backends of the implementation flow). The test supplies stand-ins so that
 * every key of the list can be resolved.
 */
const pendingOwners: ServiceRegistration = (registry) => {
  registry.register(ImplementationKbKey, () => ({}) as never);
  registry.register(SmokeBackendsKey, () => ({}) as never);
};

describe('the core registrations of the extension', () => {
  it('compose in one workspace without an "already registered" error', () => {
    expect(() =>
      createTestWorkspace({ registrations: [...CORE_REGISTRATIONS, pendingOwners] }),
    ).not.toThrow();
  });

  it('register each key once', () => {
    const keys = keysOf(CORE_REGISTRATIONS);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBeGreaterThan(40);
  });

  it('resolve every registered key, each one building its service without starting work', () => {
    const { workspace } = createTestWorkspace({
      registrations: [...CORE_REGISTRATIONS, pendingOwners],
    });
    const failures: string[] = [];
    for (const id of keysOf(CORE_REGISTRATIONS)) {
      try {
        const value: unknown = workspace.get({ id });
        if (value === undefined) failures.push(`${id}: undefined`);
      } catch (error) {
        failures.push(`${id}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('use one manifest reader, the one of C2', () => {
    const keys = keysOf(CORE_REGISTRATIONS);
    expect(keys.filter((id) => id === ManifestReaderKey.id)).toHaveLength(1);
  });

  it('include the services the extension handlers rely on', () => {
    const { workspace } = createTestWorkspace({
      registrations: [...CORE_REGISTRATIONS, pendingOwners],
    });
    for (const key of [AgentServiceKey, AcadusConfigKey, InterpreterLocatorKey]) {
      expect(workspace.has(key), key.id).toBe(true);
    }
  });
});
