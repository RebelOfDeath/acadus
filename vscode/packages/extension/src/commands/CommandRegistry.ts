import type { Disposable } from '@acadus/core';

/** What a command handler receives. Declared by the shell; handlers import the type only. */
export type CommandHandler<Context = unknown> = (
  context: Context,
  ...args: readonly unknown[]
) => unknown;

/**
 * A group of handlers for contributed commands. `ids` is known up front so the registry can tell which
 * commands have a handler without loading it; `load` runs on the first call of one of them, so a handler
 * module costs nothing at activation.
 */
export interface HandlerSource<Context = unknown> {
  readonly ids: readonly string[];
  load(): Promise<Readonly<Record<string, CommandHandler<Context>>>>;
}

/** A source over handlers that are already in memory. */
export function handlers<Context>(
  table: Readonly<Record<string, CommandHandler<Context>>>,
): HandlerSource<Context> {
  return { ids: Object.keys(table), load: () => Promise.resolve(table) };
}

/** A source that loads its module on first use: `lazyHandlers(['acadus.about'], () => import('./about'))`. */
export function lazyHandlers<Context>(
  ids: readonly string[],
  load: () => Promise<Readonly<Record<string, CommandHandler<Context>>>>,
): HandlerSource<Context> {
  let loaded: Promise<Readonly<Record<string, CommandHandler<Context>>>> | undefined;
  return {
    ids,
    load: () => {
      loaded ??= load();
      return loaded;
    },
  };
}

/** Text of the message for a command whose handler module has not landed yet. */
export function notAvailableMessage(title: string): string {
  return `${title} is not available in this build yet.`;
}

/**
 * The one table that maps contributed command ids to handlers. `package.json` declares every command; a
 * workstream adds a {@link HandlerSource} to the list in `commands/handlers/index.ts` and never touches
 * `package.json`. A command without a handler says plainly that it is not available yet.
 */
export class CommandRegistry<Context> {
  private readonly sources = new Map<string, HandlerSource<Context>>();

  constructor(
    private readonly context: () => Context,
    /** Title of a command for the "not available" message. */
    private readonly titleOf: (id: string) => string,
    private readonly report: (message: string) => void,
  ) {}

  /** Add a source. Two sources for the same command are an error, so two workstreams cannot shadow each other. */
  add(source: HandlerSource<Context>): Disposable {
    for (const id of source.ids) {
      if (this.sources.has(id)) throw new Error(`Command ${id} already has a handler.`);
    }
    for (const id of source.ids) this.sources.set(id, source);
    return {
      dispose: () => {
        for (const id of source.ids) {
          if (this.sources.get(id) === source) this.sources.delete(id);
        }
      },
    };
  }

  isWired(id: string): boolean {
    return this.sources.has(id);
  }

  wiredIds(): string[] {
    return [...this.sources.keys()].sort();
  }

  /** Run a command. Resolves with the handler's result, or `undefined` after reporting that it is not available. */
  async run(id: string, args: readonly unknown[]): Promise<unknown> {
    const source = this.sources.get(id);
    if (!source) {
      this.report(notAvailableMessage(this.titleOf(id)));
      return undefined;
    }
    const table = await source.load();
    const handler = table[id];
    if (!handler) {
      throw new Error(`The handler module for ${id} does not define it.`);
    }
    return await handler(this.context(), ...args);
  }
}
