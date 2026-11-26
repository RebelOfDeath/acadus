import * as vscode from 'vscode';
import type { AcadusEventMap, AcadusEventName, EventBus } from '@acadus/core';
import type { AcadusApi } from '../../src/extension';

export const EXTENSION_ID = 'JetBrains-Research.acadus';

export function getExtension(): vscode.Extension<AcadusApi> {
  const extension = vscode.extensions.getExtension<AcadusApi>(EXTENSION_ID);
  if (!extension) throw new Error(`Extension ${EXTENSION_ID} is not installed in the test host`);
  return extension;
}

export async function waitFor(
  condition: () => boolean,
  timeoutMs: number,
  intervalMs = 25,
): Promise<number> {
  const started = performance.now();
  while (!condition()) {
    if (performance.now() - started > timeoutMs) {
      throw new Error(`Timed out after ${timeoutMs} ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return Math.round(performance.now() - started);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Resolves with the payload of the next `name` event on the bus, or rejects after `timeoutMs`. */
export function waitForEvent<K extends AcadusEventName>(
  events: EventBus,
  name: K,
  timeoutMs: number,
): Promise<AcadusEventMap[K]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      subscription.dispose();
      reject(new Error(`No ${name} event within ${timeoutMs} ms`));
    }, timeoutMs);
    const subscription = events.on(name, (payload) => {
      clearTimeout(timer);
      subscription.dispose();
      resolve(payload);
    });
  });
}

/** Records every `name` event until disposed. */
export function collect<K extends AcadusEventName>(
  events: EventBus,
  name: K,
): { items: AcadusEventMap[K][]; clear(): void; dispose(): void } {
  const items: AcadusEventMap[K][] = [];
  const subscription = events.on(name, (payload) => items.push(payload));
  return {
    items,
    clear: () => items.splice(0),
    dispose: () => subscription.dispose(),
  };
}
