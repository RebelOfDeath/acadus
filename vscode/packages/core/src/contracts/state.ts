import type { Event } from './cancellation';

/** A server the user signed in to: address and account name only; the token is a secret. Kotlin: `KbServerEntry`. */
export interface KbServerEntry {
  url: string;
  email: string;
  /** Set when the server answered 401 to the stored token. */
  rejected: boolean;
  /** ISO instant of the last check, or the empty string. */
  checkedAt: string;
}

/** Where a state value lives: `workspace` is `workspaceState` (per folder, per user), `global` is `globalState`. */
export type StateScope = 'workspace' | 'global';

export interface StateDef<T> {
  readonly scope: StateScope;
  readonly default: T;
  /** What it records. */
  readonly description: string;
  /** Kotlin field it replaces, for the PyCharm import (`docs/decisions.md`, L2). */
  readonly kotlin?: string;
  readonly __value?: T;
}

function state<T>(def: Omit<StateDef<T>, '__value'>): StateDef<T> {
  return def;
}

/**
 * State that is not a preference: flags, dismissals, progress, caches of user choices. Kept in VS Code's
 * `workspaceState` and `globalState`, never in a file of the project. Names and shapes follow
 * `docs/parity/settings.md` (SET-03, SET-16, SET-17, SET-18). Secrets are not state; see `SecretStore`.
 */
export const STATE = {
  'acadus.paperTemplate': state<string>({
    scope: 'workspace',
    default: 'plain',
    description: 'Id of the venue template the manuscript was scaffolded with. `plain` when none.',
    kotlin: 'AcadusProjectSettings.paperTemplate',
  }),
  'acadus.dismissed.init': state<boolean>({
    scope: 'workspace',
    default: false,
    description: 'The user declined the offer to initialise Acadus in this folder.',
    kotlin: 'AcadusProjectSettings.doNotAskAboutInit',
  }),
  'acadus.dismissed.missingValuesFile': state<boolean>({
    scope: 'workspace',
    default: false,
    description: 'The user dismissed the "values file not generated yet" notice.',
    kotlin: 'AcadusProjectSettings.missingValuesFileDismissed',
  }),
  'acadus.onboarding.dismissed': state<boolean>({
    scope: 'workspace',
    default: false,
    description: 'The Get Started panel was dismissed.',
    kotlin: 'AcadusProjectSettings.onboardingDismissed',
  }),
  'acadus.onboarding.propagated': state<boolean>({
    scope: 'workspace',
    default: false,
    description: 'A first propagation ran.',
    kotlin: 'AcadusProjectSettings.onboardingPropagated',
  }),
  'acadus.onboarding.approved': state<boolean>({
    scope: 'workspace',
    default: false,
    description: 'A first rewrite was approved.',
    kotlin: 'AcadusProjectSettings.onboardingApproved',
  }),
  'acadus.onboarding.compiled': state<boolean>({
    scope: 'workspace',
    default: false,
    description: 'A first compile succeeded.',
    kotlin: 'AcadusProjectSettings.onboardingCompiled',
  }),
  'acadus.overleaf.lastSyncedCommit': state<string>({
    scope: 'workspace',
    default: '',
    description: "The shadow clone's HEAD as of the last conflict-free Overleaf sync.",
    kotlin: 'AcadusProjectSettings.overleafLastSyncedCommit',
  }),
  'acadus.kb.agentsConnected': state<{ path: string; version: string }>({
    scope: 'workspace',
    default: { path: '', version: '' },
    description: 'The project folder and acadus-kb version that agents were last connected for.',
    kotlin: 'AcadusProjectSettings.knowledgeBaseAgentsConnectedPath and ...Version',
  }),
  'acadus.lastTargets': state<Readonly<Record<string, string>>>({
    scope: 'workspace',
    default: {},
    description: 'Producer id to the name of the target chosen for it last.',
    kotlin: 'AcadusWorkspaceSettings.lastTargets',
  }),
  'acadus.settingsImportOffered': state<boolean>({
    scope: 'workspace',
    default: false,
    description: 'The one-time offer to import PyCharm settings was shown or the import ran.',
  }),
  'acadus.kb.servers': state<readonly KbServerEntry[]>({
    scope: 'global',
    default: [],
    description: 'The acadus-kb org servers the user signed in to.',
    kotlin: 'AcadusSettings.knowledgeBaseServers',
  }),
  'acadus.setupWalkthroughShown': state<boolean>({
    scope: 'global',
    default: false,
    description: 'The Get Started walkthrough was opened once.',
    kotlin: 'AcadusSettings.setupWizardShown',
  }),
} as const;

export type StateKey = keyof typeof STATE;
export type StateValue<K extends StateKey> =
  (typeof STATE)[K] extends StateDef<infer T> ? T : never;

/**
 * Typed access to workspace and global state. Replaces the flag fields of the Kotlin state classes.
 * Values are plain JSON. `get` returns the default when nothing is stored or the stored value is not of the
 * expected shape. `update` with `undefined` removes the entry.
 */
export interface StateStore {
  get<K extends StateKey>(key: K): StateValue<K>;
  update<K extends StateKey>(key: K, value: StateValue<K> | undefined): Promise<void>;
  readonly onDidChange: Event<{ readonly key: StateKey }>;
}
