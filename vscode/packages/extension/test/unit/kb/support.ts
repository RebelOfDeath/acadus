import type { WebviewLike } from '../../../src/views/messaging';
import type { ControllerEnvironment } from '../../../src/views/ViewController';

import {
  kbWorkspace as coreKbWorkspace,
  type KbTestOptions,
  type KbTestWorkspace,
} from '../../../../core/test/kb/support';

export { tempDir, type KbTestWorkspace } from '../../../../core/test/kb/support';

/**
 * A workspace over a real temporary folder with a fake acadus-kb (see the knowledge base tests of core). Prompts
 * answer from the queue a test fills, and with the safe default when nothing is queued.
 */
export async function kbWorkspace(options: KbTestOptions = {}): Promise<KbTestWorkspace> {
  const workspace = await coreKbWorkspace(options);
  workspace.prompts.lenient();
  return workspace;
}

/** A webview that records what the host posts and lets a test send what the page would. */
export class FakeWebview implements WebviewLike {
  readonly posted: { type: string; name?: string; payload?: unknown }[] = [];
  private listener: ((message: unknown) => void) | undefined;

  postMessage(message: unknown): PromiseLike<boolean> {
    this.posted.push(message as { type: string; name?: string; payload?: unknown });
    return Promise.resolve(true);
  }

  onDidReceiveMessage(listener: (message: unknown) => void): { dispose(): void } {
    this.listener = listener;
    return { dispose: () => (this.listener = undefined) };
  }

  /** The page sends a notification. */
  notify(name: string, payload?: unknown): void {
    this.listener?.({ type: 'notify', name, payload });
  }

  /** The page sends a request; resolves with the response. */
  async request(id: number, method: string, params?: unknown): Promise<unknown> {
    this.listener?.({ type: 'request', id, method, params });
    await waitUntil(() =>
      this.posted.some((m) => m.type === 'response' && (m as { id?: number }).id === id),
    );
    return this.posted.find((m) => m.type === 'response' && (m as { id?: number }).id === id);
  }

  /** The payloads of the events called `name`, oldest first. */
  events(name: string): unknown[] {
    return this.posted.filter((m) => m.type === 'event' && m.name === name).map((m) => m.payload);
  }

  last(name: string): unknown {
    return this.events(name).at(-1);
  }
}

export async function waitUntil(
  condition: () => boolean | Promise<boolean>,
  timeoutMs = 15_000,
): Promise<void> {
  const started = Date.now();
  while (!(await condition())) {
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out after ${timeoutMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

export function controllerEnvironment(
  executed: { id: string; args: readonly unknown[] }[] = [],
): ControllerEnvironment & { logged: string[] } {
  const logged: string[] = [];
  return {
    logged,
    log: {
      info: (message) => void logged.push(`info: ${message}`),
      warn: (message) => void logged.push(`warn: ${message}`),
      error: (message) => void logged.push(`error: ${message}`),
    },
    execute: (id, args) => {
      executed.push({ id, args });
      return Promise.resolve(undefined);
    },
  };
}

import {
  type AcadusWorkspace,
  type HostedKb,
  type KnowledgeBaseService,
  KnowledgeBaseServiceKey,
} from '@acadus/core';
import { createTestWorkspace } from '@acadus/core/testing';
import type { KbFlowEnvironment } from '../../../src/kb/flows';

/** A knowledge base flow environment that records what the editor was asked to do. */
export interface RecordedKbEnvironment extends KbFlowEnvironment {
  readonly tabs: { route: string | undefined; hosted: HostedKb | undefined }[];
  readonly clipboard: string[];
  readonly commands: { id: string; args: unknown[] }[];
  /** How many times the derived folder was hidden from search. */
  hidden: number;
  folder: string | undefined;
}

export function recordedEnvironment(workspace: AcadusWorkspace): RecordedKbEnvironment {
  const tabs: RecordedKbEnvironment['tabs'] = [];
  const clipboard: string[] = [];
  const commands: RecordedKbEnvironment['commands'] = [];
  const environment: RecordedKbEnvironment = {
    workspace,
    tabs,
    clipboard,
    commands,
    hidden: 0,
    folder: undefined,
    openTab: (route, hosted) => void tabs.push({ route, hosted }),
    copyToClipboard: (text) => void clipboard.push(text),
    hideDerivedFolder: () => void environment.hidden++,
    runCommand: (id, ...args) => {
      commands.push({ id, args });
      return Promise.resolve(undefined);
    },
    chooseFolder: () => Promise.resolve(environment.folder),
  };
  return environment;
}

/**
 * An in-memory workspace whose knowledge base service is `overrides`: a method a test does not give throws, so a
 * flow that reaches for something unexpected fails loudly.
 */
export function workspaceWithKb(overrides: Partial<KnowledgeBaseService>) {
  const kb = new Proxy(overrides, {
    get(target, property) {
      if (property in target) return (target as Record<string | symbol, unknown>)[property];
      if (property === 'then') return undefined;
      return () => {
        throw new Error(`The test did not provide ${String(property)}.`);
      };
    },
  }) as KnowledgeBaseService;
  const { workspace, platform } = createTestWorkspace({
    registrations: [(registry) => registry.register(KnowledgeBaseServiceKey, () => kb)],
  });
  platform.prompts.lenient();
  return { workspace, platform, prompts: platform.prompts };
}
