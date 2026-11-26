import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { serviceKey } from '../../src/contracts';
import { createTestWorkspace } from '../../src/testing';

interface A {
  name: 'a';
  b: B;
}
interface B {
  name: 'b';
}
const KeyA = serviceKey<A>('test.a');
const KeyB = serviceKey<B>('test.b');
const KeyC = serviceKey<{ c: number }>('test.c');
const KeyD = serviceKey<{ d: number }>('test.d');

describe('createWorkspace services', () => {
  it('constructs a service on first use and returns the same instance afterwards', () => {
    const factory = vi.fn(() => ({ name: 'b' as const }));
    const { workspace } = createTestWorkspace({
      registrations: [(r) => r.register(KeyB, factory)],
    });
    expect(factory).not.toHaveBeenCalled();
    expect(workspace.get(KeyB)).toBe(workspace.get(KeyB));
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it('lets a service use another through the workspace, whatever the registration order', () => {
    const { workspace } = createTestWorkspace({
      registrations: [
        (r) => r.register(KeyA, (ws) => ({ name: 'a', b: ws.get(KeyB) })),
        (r) => r.register(KeyB, () => ({ name: 'b' })),
      ],
    });
    expect(workspace.get(KeyA).b.name).toBe('b');
  });

  it('reports a cycle with the chain of keys and recovers for other keys', () => {
    const { workspace } = createTestWorkspace({
      registrations: [
        (r) => r.register(KeyC, (ws) => ({ c: ws.get(KeyD).d })),
        (r) => r.register(KeyD, (ws) => ({ d: ws.get(KeyC).c })),
        (r) => r.register(KeyB, () => ({ name: 'b' })),
      ],
    });
    expect(() => workspace.get(KeyC)).toThrow('test.c -> test.d -> test.c');
    expect(workspace.get(KeyB).name).toBe('b');
  });

  it('throws for an unregistered key, and tryGet returns undefined', () => {
    const { workspace } = createTestWorkspace();
    expect(() => workspace.get(KeyA)).toThrow('test.a');
    expect(workspace.tryGet(KeyA)).toBeUndefined();
    expect(workspace.has(KeyA)).toBe(false);
  });

  it('does not construct a service twice after a failed construction is retried successfully', () => {
    let attempts = 0;
    const { workspace } = createTestWorkspace({
      registrations: [
        (r) =>
          r.register(KeyB, () => {
            attempts++;
            if (attempts === 1) throw new Error('first try fails');
            return { name: 'b' };
          }),
      ],
    });
    expect(() => workspace.get(KeyB)).toThrow('first try fails');
    expect(workspace.get(KeyB).name).toBe('b');
  });

  it('refuses a second registration of a key', () => {
    expect(() =>
      createTestWorkspace({
        registrations: [
          (r) => r.register(KeyB, () => ({ name: 'b' })),
          (r) => r.register(KeyB, () => ({ name: 'b' })),
        ],
      }),
    ).toThrow('already registered');
  });

  it('disposes constructed services in reverse order of construction, once, and not the unused ones', () => {
    const order: string[] = [];
    const make = (name: string) => () => ({ dispose: () => order.push(name) });
    const { workspace } = createTestWorkspace({
      registrations: [
        (r) => r.register(KeyB, make('b') as never),
        (r) => r.register(KeyC, make('c') as never),
        (r) => r.register(KeyD, make('d') as never),
      ],
    });
    workspace.get(KeyC);
    workspace.get(KeyB);
    workspace.dispose();
    workspace.dispose();
    expect(order).toEqual(['b', 'c']);
    expect(workspace.isDisposed).toBe(true);
    expect(() => workspace.get(KeyB)).toThrow('disposed');
  });

  it('disposes everything and rethrows the first error', () => {
    const order: string[] = [];
    const { workspace } = createTestWorkspace({
      registrations: [
        (r) => r.register(KeyB, () => ({ dispose: () => order.push('b') }) as never),
        (r) =>
          r.register(
            KeyC,
            () =>
              ({
                dispose: () => {
                  order.push('c');
                  throw new Error('c failed');
                },
              }) as never,
          ),
      ],
    });
    workspace.get(KeyB);
    workspace.get(KeyC);
    expect(() => workspace.dispose()).toThrow('c failed');
    expect(order).toEqual(['c', 'b']);
  });
});

describe('createWorkspace paths', () => {
  it('names the workspace after the folder and trims a trailing separator from the root', () => {
    const { workspace } = createTestWorkspace({ root: '/work/my paper/' });
    expect(workspace.root).toBe('/work/my paper');
    expect(workspace.name).toBe('my paper');
  });

  it('resolves project-relative paths, accepting / and \\', () => {
    const { workspace } = createTestWorkspace({ root: '/work/proj' });
    expect(workspace.resolve('.acadus', 'manifest.yaml')).toBe(
      path.resolve('/work/proj/.acadus/manifest.yaml'),
    );
    expect(workspace.resolve('paper\\main.tex')).toBe(path.resolve('/work/proj/paper/main.tex'));
  });

  it('turns an absolute path inside the project into a relative path with /', () => {
    const { workspace } = createTestWorkspace({ root: '/work/proj' });
    expect(workspace.relativeOf(path.resolve('/work/proj/paper/main.tex'))).toBe('paper/main.tex');
    expect(workspace.relativeOf(path.resolve('/work/proj'))).toBe('');
  });

  it('returns undefined for paths outside the project, including a sibling with the same prefix', () => {
    const { workspace } = createTestWorkspace({ root: '/work/proj' });
    expect(workspace.relativeOf(path.resolve('/work/other/a.txt'))).toBeUndefined();
    expect(workspace.relativeOf(path.resolve('/work/proj2/a.txt'))).toBeUndefined();
    expect(workspace.relativeOf(path.resolve('/work'))).toBeUndefined();
  });

  it('handles unicode and spaces in the root', () => {
    const { workspace } = createTestWorkspace({ root: '/work/项目 ü' });
    expect(workspace.relativeOf(path.resolve('/work/项目 ü/a b.tex'))).toBe('a b.tex');
  });
});
