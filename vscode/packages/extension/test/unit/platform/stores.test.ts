import { describe, expect, it } from 'vitest';
import { SecretKeys } from '@acadus/core';
import {
  type MementoLike,
  MementoStateStore,
  sameShape,
} from '../../../src/platform/MementoStateStore';
import { SecretStorageStore } from '../../../src/platform/SecretStorageStore';

class FakeMemento implements MementoLike {
  readonly data = new Map<string, unknown>();
  get(key: string): unknown {
    return this.data.get(key);
  }
  update(key: string, value: unknown): PromiseLike<void> {
    if (value === undefined) this.data.delete(key);
    else this.data.set(key, value);
    return Promise.resolve();
  }
}

describe('sameShape', () => {
  it('compares primitive types, arrays and objects with fixed fields', () => {
    expect(sameShape('a', 'b')).toBe(true);
    expect(sameShape('a', 1)).toBe(false);
    expect(sameShape(false, true)).toBe(true);
    expect(sameShape(false, 'true')).toBe(false);
    expect(sameShape([], [1, 2])).toBe(true);
    expect(sameShape([], {})).toBe(false);
    expect(sameShape({ path: '', version: '' }, { path: 'a', version: '1' })).toBe(true);
    expect(sameShape({ path: '', version: '' }, { path: 'a' })).toBe(false);
    expect(sameShape({ path: '', version: '' }, { path: 1, version: '1' })).toBe(false);
    expect(sameShape({}, { any: 'thing' })).toBe(true);
    expect(sameShape({}, [])).toBe(false);
    expect(sameShape({}, null)).toBe(false);
  });
});

describe('MementoStateStore', () => {
  function create(folderId = 'file:///a') {
    const workspaceState = new FakeMemento();
    const globalState = new FakeMemento();
    return {
      workspaceState,
      globalState,
      store: new MementoStateStore(workspaceState, globalState, folderId),
    };
  }

  it('returns defaults, and a stored value after an update', async () => {
    const { store } = create();
    expect(store.get('acadus.paperTemplate')).toBe('plain');
    expect(store.get('acadus.dismissed.init')).toBe(false);
    await store.update('acadus.paperTemplate', 'acm');
    expect(store.get('acadus.paperTemplate')).toBe('acm');
    await store.update('acadus.paperTemplate', undefined);
    expect(store.get('acadus.paperTemplate')).toBe('plain');
  });

  it('keeps workspace state per folder and global state shared', async () => {
    const workspaceState = new FakeMemento();
    const globalState = new FakeMemento();
    const a = new MementoStateStore(workspaceState, globalState, 'file:///a');
    const b = new MementoStateStore(workspaceState, globalState, 'file:///b');
    await a.update('acadus.onboarding.compiled', true);
    const servers = [
      { url: 'https://kb.example.org', email: 'a@b.c', rejected: false, checkedAt: '' },
    ];
    await a.update('acadus.kb.servers', servers);
    expect(a.get('acadus.onboarding.compiled')).toBe(true);
    expect(b.get('acadus.onboarding.compiled')).toBe(false);
    expect(b.get('acadus.kb.servers')).toEqual(servers);
    expect([...workspaceState.data.keys()]).toEqual(['acadus.onboarding.compiled@file:///a']);
    expect([...globalState.data.keys()]).toEqual(['acadus.kb.servers']);
  });

  it('reads a stored value of the wrong shape as the default and refuses to write one', async () => {
    const { store, workspaceState } = create();
    workspaceState.data.set('acadus.onboarding.compiled@file:///a', 'yes');
    expect(store.get('acadus.onboarding.compiled')).toBe(false);
    workspaceState.data.set('acadus.kb.agentsConnected@file:///a', { path: 1 });
    expect(store.get('acadus.kb.agentsConnected')).toEqual({ path: '', version: '' });
    await expect(store.update('acadus.onboarding.compiled', 'yes' as never)).rejects.toThrow(
      /wrong shape/,
    );
  });

  it('stores structured values and raises a change event', async () => {
    const { store } = create();
    const keys: string[] = [];
    store.onDidChange((event) => keys.push(event.key));
    await store.update('acadus.kb.agentsConnected', { path: '/p', version: '1.1.0' });
    await store.update('acadus.lastTargets', { train: 'hpc' });
    expect(store.get('acadus.kb.agentsConnected')).toEqual({ path: '/p', version: '1.1.0' });
    expect(store.get('acadus.lastTargets')).toEqual({ train: 'hpc' });
    expect(keys).toEqual(['acadus.kb.agentsConnected', 'acadus.lastTargets']);
  });
});

describe('SecretStorageStore', () => {
  function create() {
    const data = new Map<string, string>();
    const operations: string[] = [];
    const store = new SecretStorageStore({
      get: (key) => Promise.resolve(data.get(key)),
      store: (key, value) => {
        operations.push(`store ${key}`);
        data.set(key, value);
        return Promise.resolve();
      },
      delete: (key) => {
        operations.push(`delete ${key}`);
        data.delete(key);
        return Promise.resolve();
      },
    });
    return { data, operations, store };
  }

  it('stores, reads and deletes', async () => {
    const { store, operations } = create();
    const key = SecretKeys.overleafToken('https://git.overleaf.com/abc');
    expect(await store.get(key)).toBeUndefined();
    await store.set(key, 'token');
    expect(await store.get(key)).toBe('token');
    await store.set(key, undefined);
    expect(await store.get(key)).toBeUndefined();
    expect(operations).toEqual([`store ${key}`, `delete ${key}`]);
  });

  it('treats an empty value as missing and an empty write as a delete', async () => {
    const { store, data } = create();
    data.set('k', '');
    expect(await store.get('k')).toBeUndefined();
    await store.set('k', 'v');
    await store.set('k', '');
    expect(data.has('k')).toBe(false);
  });
});
