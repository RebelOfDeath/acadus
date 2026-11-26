import { describe, expect, it } from 'vitest';
import {
  InterpreterLocatorKey,
  ManifestReaderKey,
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

describe('the core registrations of the extension', () => {
  it('compose in one workspace without an "already registered" error', () => {
    expect(() => createTestWorkspace({ registrations: [...CORE_REGISTRATIONS] })).not.toThrow();
  });

  it('register each key once', () => {
    const keys = keysOf(CORE_REGISTRATIONS);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBeGreaterThan(40);
  });

  it('resolve every registered key, each one building its service without starting work', () => {
    const { workspace } = createTestWorkspace({
      registrations: [...CORE_REGISTRATIONS],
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
      registrations: [...CORE_REGISTRATIONS],
    });
    for (const key of [AgentServiceKey, AcadusConfigKey, InterpreterLocatorKey]) {
      expect(workspace.has(key), key.id).toBe(true);
    }
  });
});
