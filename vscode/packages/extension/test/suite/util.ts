import * as vscode from 'vscode';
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
