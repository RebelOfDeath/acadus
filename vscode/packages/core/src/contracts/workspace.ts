import type { Clock } from './clock';
import type { Disposable } from './disposable';
import type { Documents } from './documents';
import type { Environment } from './environment';
import type { EventBus } from './events';
import type { FileSystem } from './fs';
import type { Logger } from './logger';
import type { McpEndpoint } from './mcp';
import type { ProcessRunner } from './process';
import type { Prompts } from './prompts';
import type { Resources } from './resources';
import type { SecretStore } from './secrets';
import type { Settings } from './settings';
import type { StateStore } from './state';

/**
 * A token that names a service in a workspace and carries its type. Declare one next to the service's
 * interface, with a unique id:
 *
 * ```ts
 * export const ProvenanceGraphServiceKey = serviceKey<ProvenanceGraphService>('acadus.provenanceGraph');
 * ```
 *
 * Code that needs the service imports the key and the interface (types only) and never the implementation,
 * which is what keeps services free of import cycles.
 */
export interface ServiceKey<T> {
  readonly id: string;
  /** Phantom field that carries `T` for type inference. Never set. */
  readonly __type?: T;
}

export function serviceKey<T>(id: string): ServiceKey<T> {
  return { id };
}

/**
 * The platform seams, as one workspace sees them. Everything the Kotlin engine took from the IntelliJ
 * platform is a member here.
 */
export interface PlatformServices {
  readonly fs: FileSystem;
  readonly documents: Documents;
  readonly process: ProcessRunner;
  readonly prompts: Prompts;
  readonly secrets: SecretStore;
  readonly settings: Settings;
  readonly state: StateStore;
  readonly events: EventBus;
  readonly log: Logger;
  readonly clock: Clock;
  readonly env: Environment;
  /** The extension's own MCP server (shared by all folders of the window). */
  readonly mcp: McpEndpoint;
  /** Files the plugin bundles (templates, prompts, `.sty` files, skills). */
  readonly resources: Resources;
}

/**
 * One workspace folder with Acadus: its root, its platform seams, and a registry of services built on
 * demand. Replaces IntelliJ's `Project` and `project.service<T>()`.
 *
 * Rules:
 * - `get` constructs the service on first use and returns the same instance afterwards. Services are
 *   constructed synchronously, with no side effects beyond their own fields; start work in a method.
 * - A service that needs another calls `workspace.get(OtherKey)` in its constructor or later. A cycle in
 *   constructors is an error that names the chain.
 * - On `dispose`, services that have a `dispose` method are disposed in reverse order of construction.
 * - A multi-root window has one workspace per folder; nothing is shared between them except what the
 *   platform seams share (user settings, secrets, global state).
 */
export interface AcadusWorkspace extends Disposable {
  /** Absolute native path of the folder, without a trailing separator. */
  readonly root: string;
  /** The folder's name (its last path segment). */
  readonly name: string;
  readonly platform: PlatformServices;
  get<T>(key: ServiceKey<T>): T;
  /** Like `get`, but `undefined` when no registration exists. Does not construct a registered service. */
  tryGet<T>(key: ServiceKey<T>): T | undefined;
  has(key: ServiceKey<unknown>): boolean;
  readonly isDisposed: boolean;
  /** The absolute path of a project-relative path (`/` or native separators). */
  resolve(...relative: string[]): string;
  /**
   * The project-relative path (with `/`) of an absolute path inside the project, or `undefined` for a path
   * outside it.
   */
  relativeOf(absolute: string): string | undefined;
}

/** Registers service factories. Each workstream exports one function that takes a registry. */
export interface ServiceRegistry {
  /**
   * Register a factory for `key`. The factory runs once, on the first `get`. Registering a key twice
   * throws, so two workstreams cannot silently replace each other's service.
   */
  register<T>(key: ServiceKey<T>, factory: (workspace: AcadusWorkspace) => T): void;
}

/** A function that adds a workstream's services to a registry. */
export type ServiceRegistration = (registry: ServiceRegistry) => void;
