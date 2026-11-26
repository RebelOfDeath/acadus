import path from 'node:path';
import type {
  AcadusWorkspace,
  PlatformServices,
  ServiceKey,
  ServiceRegistration,
  ServiceRegistry,
} from '../contracts';

export interface CreateWorkspaceOptions {
  /** Absolute path of the folder. */
  root: string;
  /** Display name. Default: the last segment of `root`. */
  name?: string;
  platform: PlatformServices;
  /** Service registrations, applied in order. */
  registrations?: readonly ServiceRegistration[];
}

interface Slot {
  factory: (workspace: AcadusWorkspace) => unknown;
  instance?: unknown;
  created: boolean;
}

function hasDispose(value: unknown): value is { dispose(): void } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { dispose?: unknown }).dispose === 'function'
  );
}

function trimTrailingSeparator(p: string): string {
  const root = path.parse(p).root;
  let out = p;
  while (out.length > root.length && (out.endsWith('/') || out.endsWith('\\'))) {
    out = out.slice(0, -1);
  }
  return out;
}

/** Build an {@link AcadusWorkspace} with a lazy, cycle-checked, disposable service container. */
export function createWorkspace(options: CreateWorkspaceOptions): AcadusWorkspace {
  const root = trimTrailingSeparator(options.root);
  const name = options.name ?? path.basename(root);
  const slots = new Map<string, Slot>();
  const constructing: string[] = [];
  const constructed: unknown[] = [];
  let disposed = false;

  const registry: ServiceRegistry = {
    register(key, factory) {
      if (slots.has(key.id)) throw new Error(`A service is already registered for "${key.id}".`);
      slots.set(key.id, { factory: factory, created: false });
    },
  };

  const workspace: AcadusWorkspace = {
    root,
    name,
    platform: options.platform,
    get isDisposed() {
      return disposed;
    },
    get<T>(key: ServiceKey<T>): T {
      if (disposed) throw new Error(`The workspace was disposed; cannot get "${key.id}".`);
      const slot = slots.get(key.id);
      if (!slot) throw new Error(`No service is registered for "${key.id}".`);
      if (slot.created) return slot.instance as T;
      if (constructing.includes(key.id)) {
        throw new Error(`Circular service dependency: ${[...constructing, key.id].join(' -> ')}.`);
      }
      constructing.push(key.id);
      try {
        slot.instance = slot.factory(workspace);
        slot.created = true;
        constructed.push(slot.instance);
      } finally {
        constructing.pop();
      }
      return slot.instance as T;
    },
    tryGet<T>(key: ServiceKey<T>): T | undefined {
      return slots.has(key.id) && !disposed ? workspace.get(key) : undefined;
    },
    has(key) {
      return slots.has(key.id);
    },
    resolve(...relative) {
      return path.resolve(
        root,
        ...relative.map((segment) => segment.replaceAll('\\', path.sep).replaceAll('/', path.sep)),
      );
    },
    relativeOf(absolute) {
      const rel = path.relative(root, absolute);
      if (rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
        return rel === '' ? '' : undefined;
      }
      return rel.split(path.sep).join('/');
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      let failed = false;
      let firstError: unknown;
      for (const instance of constructed.splice(0).reverse()) {
        if (!hasDispose(instance)) continue;
        try {
          instance.dispose();
        } catch (error) {
          if (!failed) {
            failed = true;
            firstError = error;
          }
        }
      }
      if (failed) throw firstError;
    },
  };

  for (const register of options.registrations ?? []) register(registry);
  return workspace;
}
