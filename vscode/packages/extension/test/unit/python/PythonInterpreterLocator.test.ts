import { describe, expect, it } from 'vitest';
import type { Producer } from '@acadus/core';
import { createTestWorkspace } from '@acadus/core/testing';
import {
  type PythonEnvironmentsPort,
  PythonInterpreterLocator,
} from '../../../src/python/PythonInterpreterLocator';

interface Environment {
  id: string;
  path: string;
}
interface Change {
  folderRoot?: string;
  environment?: Environment;
}

class FakePython implements PythonEnvironmentsPort {
  ready = true;
  activations = 0;
  active: Environment | undefined = { id: 'env1', path: '/envs/one/bin/python' };
  executables = new Map<string, string | undefined>([['env1', '/envs/one/bin/python']]);
  resolveCalls = 0;
  failResolve = false;
  private listeners: ((change: Change) => void)[] = [];

  isReady(): boolean {
    return this.ready;
  }
  requestActivation(): void {
    this.activations += 1;
  }
  activeEnvironmentPath(): Environment | undefined {
    return this.active;
  }
  resolveExecutable(environment: Environment): Promise<string | undefined> {
    this.resolveCalls += 1;
    if (this.failResolve) return Promise.reject(new Error('python extension failed'));
    return Promise.resolve(this.executables.get(environment.id));
  }
  onDidChange(listener: (change: Change) => void) {
    this.listeners.push(listener);
    return { dispose: () => (this.listeners = this.listeners.filter((l) => l !== listener)) };
  }
  fire(change: Change): void {
    for (const listener of this.listeners) listener(change);
  }
  get listenerCount(): number {
    return this.listeners.length;
  }
}

const producer = (interpreter: string): Producer =>
  ({ id: 'p', script: 's.py', inputs: [], artifacts: [], interpreter }) as unknown as Producer;

function create(files: Record<string, string> = {}) {
  const { workspace } = createTestWorkspace({ root: '/project', files });
  const python = new FakePython();
  const locator = new PythonInterpreterLocator(workspace, python);
  return { workspace, python, locator };
}

describe('PythonInterpreterLocator', () => {
  it('returns the executable of the environment the Python extension selected', async () => {
    const { locator } = create();
    expect(await locator.locate(null)).toBe('/envs/one/bin/python');
    expect(await locator.locate(producer('project'))).toBe('/envs/one/bin/python');
  });

  it('keeps the interpreter a producer names itself, unchecked', async () => {
    const { locator, python } = create();
    expect(await locator.locate(producer('/opt/py311/bin/python'))).toBe('/opt/py311/bin/python');
    expect(python.resolveCalls).toBe(0);
  });

  it('falls back to the project virtual environment when the Python extension is not active, and asks it to start once', async () => {
    const { locator, python } = create({ '/project/.venv/bin/python': '' });
    python.ready = false;
    expect(await locator.locate(null)).toBe('/project/.venv/bin/python');
    expect(await locator.locate(null)).toBe('/project/.venv/bin/python');
    expect(python.activations).toBe(1);
    expect(python.listenerCount).toBe(0);
  });

  it('falls back when the extension has no selection, cannot resolve it, or fails', async () => {
    const { locator, python } = create({ '/project/venv/bin/python': '' });
    python.active = undefined;
    expect(await locator.locate(null)).toBe('/project/venv/bin/python');
    python.active = { id: 'env2', path: 'python' };
    expect(await locator.locate(null)).toBe('/project/venv/bin/python');
    python.failResolve = true;
    python.active = { id: 'env3', path: '/x' };
    expect(await locator.locate(null)).toBe('/project/venv/bin/python');
  });

  it('answers undefined when nothing is known anywhere', async () => {
    const { locator, python } = create();
    python.active = undefined;
    expect(await locator.locate(null)).toBeUndefined();
  });

  it('caches the resolved executable of an environment until a change event', async () => {
    const { locator, python } = create();
    await locator.locate(null);
    await locator.locate(null);
    await locator.locate(null);
    expect(python.resolveCalls).toBe(1);
    python.fire({});
    await locator.locate(null);
    expect(python.resolveCalls).toBe(2);
  });

  it('prefers the environment of the last change event over a query that lags behind a switch', async () => {
    const { locator, python } = create();
    python.executables.set('env2', '/envs/two/bin/python');
    expect(await locator.locate(null)).toBe('/envs/one/bin/python');
    // The user switches; the event arrives but the query still answers with the old environment.
    python.fire({
      folderRoot: '/project',
      environment: { id: 'env2', path: '/envs/two/bin/python' },
    });
    expect(await locator.locate(null)).toBe('/envs/two/bin/python');
  });

  it('ignores the event of another folder for the lag fix, but still drops its cache', async () => {
    const { locator, python } = create();
    await locator.locate(null);
    python.fire({ folderRoot: '/elsewhere', environment: { id: 'env9', path: '/e9' } });
    expect(await locator.locate(null)).toBe('/envs/one/bin/python');
    expect(python.resolveCalls).toBe(2);
  });

  it('stops listening on dispose', async () => {
    const { locator, python } = create();
    await locator.locate(null);
    expect(python.listenerCount).toBe(1);
    locator.dispose();
    expect(python.listenerCount).toBe(0);
  });
});
