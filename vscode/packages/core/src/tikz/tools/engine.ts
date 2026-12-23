import type * as engineModule from '@acadus/tikz-engine';
import { pathToFileURL } from 'node:url';
import { serviceKey } from '../../contracts';

/** The diagram engine, a large ES module that no bundle carries (`packages/tikz-engine`). */
export type TikzEngine = typeof engineModule;

export interface TikzEngineLoader {
  load(): Promise<TikzEngine>;
}

export const TikzEngineKey = serviceKey<TikzEngineLoader>('acadus.tikz.engine');

/**
 * The engine at `file`, the `engine.mjs` a host ships next to its bundle. Nothing is read until the first use.
 * The specifier is not a literal, so a bundler leaves the `import()` as it is.
 */
export function tikzEngineAt(file: string): TikzEngineLoader {
  let loading: Promise<TikzEngine> | undefined;
  return {
    load() {
      loading ??= (import(pathToFileURL(file).href) as Promise<TikzEngine>).catch(
        (error: unknown) => {
          loading = undefined;
          throw new Error(
            `The diagram engine at ${file} could not be loaded: ${error instanceof Error ? error.message : String(error)}`,
          );
        },
      );
      return loading;
    },
  };
}
