import {
  type Disposable,
  Emitter,
  type Event,
  STATE,
  type StateKey,
  type StateStore,
  type StateValue,
} from '@acadus/core';

/** The part of `vscode.Memento` that the store uses. */
export interface MementoLike {
  get(key: string): unknown;
  update(key: string, value: unknown): PromiseLike<void>;
}

/** True when `value` has the same JSON shape as `template`: same primitive type, array or object. */
export function sameShape(template: unknown, value: unknown): boolean {
  if (Array.isArray(template)) return Array.isArray(value);
  if (template === null) return value === null;
  if (typeof template === 'object') {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    // Objects with fixed fields (`{ path, version }`) keep their field types; open maps accept any values.
    const expected = Object.entries(template as Record<string, unknown>);
    if (expected.length === 0) return true;
    return expected.every(([field, sample]) =>
      sameShape(sample, (value as Record<string, unknown>)[field]),
    );
  }
  return typeof value === typeof template;
}

/**
 * {@link StateStore} over `workspaceState` and `globalState`. Workspace-scoped keys are stored per
 * workspace folder (`workspaceState` is shared by every folder of a window), under
 * `<key>@<folder id>`. A stored value of the wrong shape reads as the default.
 */
export class MementoStateStore implements StateStore, Disposable {
  private readonly emitter = new Emitter<{ readonly key: StateKey }>();
  readonly onDidChange: Event<{ readonly key: StateKey }> = this.emitter.event;

  constructor(
    private readonly workspaceState: MementoLike,
    private readonly globalState: MementoLike,
    /** Identifies the folder; used as the suffix of workspace-scoped keys. */
    private readonly folderId: string,
  ) {}

  private location(key: StateKey): { memento: MementoLike; storageKey: string } {
    return STATE[key].scope === 'global'
      ? { memento: this.globalState, storageKey: key }
      : { memento: this.workspaceState, storageKey: `${key}@${this.folderId}` };
  }

  get<K extends StateKey>(key: K): StateValue<K> {
    const { memento, storageKey } = this.location(key);
    const stored = memento.get(storageKey);
    const fallback = STATE[key].default as StateValue<K>;
    if (stored === undefined || !sameShape(fallback, stored)) return fallback;
    return stored as StateValue<K>;
  }

  async update<K extends StateKey>(key: K, value: StateValue<K> | undefined): Promise<void> {
    if (value !== undefined && !sameShape(STATE[key].default, value)) {
      throw new Error(`The value for ${key} has the wrong shape.`);
    }
    const { memento, storageKey } = this.location(key);
    await memento.update(storageKey, value);
    this.emitter.fire({ key });
  }

  dispose(): void {
    this.emitter.dispose();
  }
}
