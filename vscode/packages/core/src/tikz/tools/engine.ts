import type * as engineModule from '@acadus/tikz-engine';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { serviceKey } from '../../contracts';

/** The diagram engine, a large ES module that no bundle carries (`packages/tikz-engine`). */
export type TikzEngine = typeof engineModule;

export interface TikzEngineLoader {
  load(): Promise<TikzEngine>;
}

export const TikzEngineKey = serviceKey<TikzEngineLoader>('acadus.tikz.engine');

/** How long one picture may take to draw. The first also loads the engine. */
const RENDER_LIMIT_MS = 20_000;

// Draws a picture to find out whether drawing it ends.
const PROBE = `
const { parentPort, workerData } = require('node:worker_threads');
const engine = import(workerData);
parentPort.on('message', async (input) => {
  try {
    await new (await engine).TikzSession().update(input);
    parentPort.postMessage(null);
  } catch (error) {
    parentPort.postMessage(String((error && error.message) || error));
  }
});
`;

/**
 * A second thread that draws each picture first. The engine bounds what it knows to repeat, but a loop it does
 * not know would block this thread for good: the server would neither answer nor stop. A thread of its own can
 * be ended, so such a picture ends in an error.
 */
function probeAt(url: string, limitMs: number): (input: unknown) => Promise<void> {
  let worker: Worker | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  const draw = (input: unknown): Promise<void> =>
    new Promise((resolve, reject) => {
      const probe = (worker ??= new Worker(PROBE, {
        eval: true,
        workerData: url,
        resourceLimits: { maxOldGenerationSizeMb: 1024 },
      }));
      const finish = (failure?: string): void => {
        clearTimeout(timer);
        probe.removeAllListeners('message').removeAllListeners('error');
        probe.unref();
        if (failure === undefined) return resolve();
        reject(new Error(failure));
      };
      const drop = (failure: string): void => {
        worker = undefined;
        void probe.terminate();
        finish(failure);
      };
      const timer = setTimeout(
        () =>
          drop(
            `The diagram engine did not finish this picture within ${limitMs / 1000} s. Look for a macro, a loop or a path that repeats without end.`,
          ),
        limitMs,
      );
      probe.ref();
      probe.once('message', (failure: string | null) => finish(failure ?? undefined));
      probe.once('error', (error) => drop(`The diagram engine stopped: ${error.message}`));
      probe.postMessage(input);
    });

  // One picture at a time, so that the time limit is that picture's own.
  return (input) => {
    const next = queue.then(() => draw(input));
    queue = next.catch(() => undefined);
    return next;
  };
}

/** The engine with each render tried in the probe thread before it runs here. */
function guarded(engine: TikzEngine, url: string, limitMs: number): TikzEngine {
  const probe = probeAt(url, limitMs);
  class GuardedSession extends engine.TikzSession {
    override async update(
      input: Parameters<engineModule.TikzSession['update']>[0],
    ): ReturnType<engineModule.TikzSession['update']> {
      await probe(input);
      return await super.update(input);
    }
  }
  return { ...engine, TikzSession: GuardedSession };
}

/**
 * The engine at `file`, the `engine.mjs` a host ships next to its bundle. Nothing is read until the first use.
 * The specifier is not a literal, so a bundler leaves the `import()` as it is.
 */
export function tikzEngineAt(file: string, limitMs: number = RENDER_LIMIT_MS): TikzEngineLoader {
  let loading: Promise<TikzEngine> | undefined;
  return {
    load() {
      const url = pathToFileURL(file).href;
      loading ??= (import(url) as Promise<TikzEngine>).then(
        (engine) => guarded(engine, url, limitMs),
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
