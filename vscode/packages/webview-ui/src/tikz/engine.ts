import type * as Engine from '@acadus/tikz-engine';

export type EngineModule = typeof Engine;

/** The engine is built once and sits next to the page's script, so the page loads it at run time. */
export function loadEngine(base: string = import.meta.url): Promise<EngineModule> {
  const url = new URL('./engine/engine.mjs', base).href;
  return import(url) as Promise<EngineModule>;
}
