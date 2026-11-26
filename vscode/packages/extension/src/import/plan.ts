import {
  isUserOnly,
  type SettingKey,
  type Settings,
  SETTINGS,
  type SettingDef,
  type StateKey,
  type StateStore,
  STATE,
  validateSettingValue,
} from '@acadus/core';
import { type IdeaComponent, type IdeaValue, parseIdeaState } from './ideaState';

/** The two project files of the PyCharm plugin that the import reads, relative to the project root. */
export const IDEA_FILES = {
  project: { path: '.idea/acadus.xml', component: 'AcadusProjectSettings' },
  runner: { path: '.idea/acadus-runner.xml', component: 'AcadusRunnerSettings' },
} as const;

export type IdeaFileId = keyof typeof IDEA_FILES;

/** Said in the confirmation, the result and the offer: the PyCharm password safe cannot be read from here. */
export const SECRETS_NOTICE =
  'Tokens and keys are not imported, because the PyCharm password safe cannot be read from VS Code. Enter them again with Acadus: Set AI Rewrite API Key, Connect to Overleaf and Sign In to Knowledge Base Server.';

export interface Source {
  readonly file: IdeaFileId;
  readonly option: string;
}

export interface PlannedSetting {
  readonly key: SettingKey;
  readonly value: string | number | boolean;
  readonly source: Source;
  /** Set for a path that does not exist on this machine. The value is still imported. */
  readonly note?: string;
}

export interface PlannedState {
  readonly key: StateKey;
  readonly value: unknown;
  readonly source: Source;
}

export type SkipReason =
  /** The value equals what VS Code already has, or the default. */
  | 'unchanged'
  /** The workspace already sets a different value; the import never overwrites. */
  | 'already-set'
  | 'invalid'
  /** The Kotlin option has no VS Code counterpart (decisions L12, SET-03). */
  | 'no-counterpart'
  /** The setting lives in user scope, where a project file must not write. */
  | 'user-level'
  | 'unknown';

export interface SkippedItem {
  readonly source: Source;
  readonly reason: SkipReason;
  readonly detail?: string;
}

export interface ImportPlan {
  readonly settings: readonly PlannedSetting[];
  readonly state: readonly PlannedState[];
  readonly skipped: readonly SkippedItem[];
  /** Files that exist but could not be read or parsed, each as a sentence. */
  readonly problems: readonly string[];
  /** The files that were found. */
  readonly filesFound: readonly IdeaFileId[];
}

/** Raw text of the files, or `null` for a file that does not exist. */
export type IdeaFiles = Readonly<Partial<Record<IdeaFileId, string | null>>>;

export interface PlanContext {
  /** Absolute path of the project folder, the value of `$PROJECT_DIR$`. */
  readonly root: string;
  readonly homeDir: string;
  readonly settings: Pick<Settings, 'inspect'>;
  readonly state: Pick<StateStore, 'get'>;
  pathExists(absolute: string): Promise<boolean>;
}

/** Options that exist in the Kotlin `State` classes and have no counterpart in VS Code. */
const NO_COUNTERPART: Readonly<Record<string, string>> = {
  seededFromAppSettings:
    'VS Code layers user and workspace settings, so nothing is copied between them (SET-03).',
  compileAfterPropagate: 'The option is unused in the plugin and is not ported (decision L12).',
  texifySuggestionDismissed: 'VS Code makes no suggestion to install a LaTeX extension.',
};

type StateType = 'boolean' | 'string';

/**
 * Kotlin option to workspace state. Options that become settings are found through `origin.kotlin` of the
 * settings registry, so this table holds only the flags and bookkeeping values (`STATE[...].kotlin`).
 */
export const STATE_FIELDS: Readonly<Record<string, { key: StateKey; type: StateType }>> = {
  paperTemplate: { key: 'acadus.paperTemplate', type: 'string' },
  doNotAskAboutInit: { key: 'acadus.dismissed.init', type: 'boolean' },
  missingValuesFileDismissed: { key: 'acadus.dismissed.missingValuesFile', type: 'boolean' },
  onboardingDismissed: { key: 'acadus.onboarding.dismissed', type: 'boolean' },
  onboardingPropagated: { key: 'acadus.onboarding.propagated', type: 'boolean' },
  onboardingApproved: { key: 'acadus.onboarding.approved', type: 'boolean' },
  onboardingCompiled: { key: 'acadus.onboarding.compiled', type: 'boolean' },
  overleafLastSyncedCommit: { key: 'acadus.overleaf.lastSyncedCommit', type: 'string' },
};

const AGENTS_PATH = 'knowledgeBaseAgentsConnectedPath';
const AGENTS_VERSION = 'knowledgeBaseAgentsConnectedVersion';

/** Settings whose value is a path on this machine (the check that it exists applies to these). */
const PATH_SETTINGS: ReadonlySet<SettingKey> = new Set<SettingKey>([
  'acadus.implementation.worktreeRoot',
  'acadus.knowledgeBase.externalPath',
  'acadus.runner.acadusExpExecutable',
]);

/** Lookup of settings by the Kotlin field they replace, for one component. */
function settingsByKotlin(component: string): Map<string, SettingKey> {
  const out = new Map<string, SettingKey>();
  for (const [key, def] of Object.entries(SETTINGS)) {
    const [owner, field] = (def as SettingDef<unknown>).origin.kotlin.split('.');
    if (owner === component && field !== undefined) out.set(field, key as SettingKey);
  }
  return out;
}

/** The Kotlin fields (without class) of `component` that the registries cover. For tests. */
export function coveredFields(component: string): string[] {
  const fromSettings = [...settingsByKotlin(component).keys()];
  if (component !== IDEA_FILES.project.component) return fromSettings;
  return [...fromSettings, ...Object.keys(STATE_FIELDS), AGENTS_PATH, AGENTS_VERSION];
}

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function expandMacros(text: string, ctx: PlanContext): string {
  return text.replaceAll('$PROJECT_DIR$', ctx.root).replaceAll('$USER_HOME$', ctx.homeDir);
}

type Converted = { ok: true; value: string | number | boolean } | { ok: false; detail: string };

function convert(def: SettingDef<unknown>, raw: IdeaValue, ctx: PlanContext): Converted {
  if (typeof raw !== 'string') return { ok: false, detail: 'The option holds a list or a map.' };
  switch (def.type) {
    case 'string': {
      const text = expandMacros(raw, ctx).trim();
      if (def.enum) {
        const wanted = text.toLowerCase().replaceAll('_', '-');
        const match = def.enum.find((value) => value.toLowerCase() === wanted);
        return match === undefined
          ? {
              ok: false,
              detail: `"${raw}" is not one of ${def.enum.map((v) => `"${v}"`).join(', ')}.`,
            }
          : { ok: true, value: match };
      }
      return { ok: true, value: text };
    }
    case 'boolean': {
      const text = raw.trim().toLowerCase();
      if (text === 'true' || text === 'false') return { ok: true, value: text === 'true' };
      return { ok: false, detail: `"${raw}" is not true or false.` };
    }
    case 'integer':
    case 'number': {
      const text = raw.trim();
      if (!/^-?\d+(\.\d+)?$/.test(text)) return { ok: false, detail: `"${raw}" is not a number.` };
      return { ok: true, value: Number(text) };
    }
    case 'object':
      return { ok: false, detail: 'The option is an object, which the project files do not hold.' };
  }
}

/** The text of one planned value for the confirmation: `"paper/"`, `true`, `42`. */
export function displayValue(value: unknown): string {
  return JSON.stringify(value);
}

async function planComponent(
  file: IdeaFileId,
  component: IdeaComponent,
  ctx: PlanContext,
  out: { settings: PlannedSetting[]; state: PlannedState[]; skipped: SkippedItem[] },
): Promise<void> {
  const bySetting = settingsByKotlin(IDEA_FILES[file].component);
  const stateFields = file === 'project' ? STATE_FIELDS : {};
  const agentsHandled = { path: false, version: false };

  for (const [option, raw] of component.options) {
    const source: Source = { file, option };
    const skip = (reason: SkipReason, detail?: string) =>
      out.skipped.push({ source, reason, ...(detail !== undefined ? { detail } : {}) });

    if (file === 'project' && (option === AGENTS_PATH || option === AGENTS_VERSION)) {
      agentsHandled[option === AGENTS_PATH ? 'path' : 'version'] = true;
      continue;
    }

    const settingKey = bySetting.get(option);
    if (settingKey !== undefined) {
      const def = SETTINGS[settingKey] as SettingDef<unknown>;
      if (isUserOnly(settingKey)) {
        skip('user-level', `${settingKey} can only be set in the user settings.`);
        continue;
      }
      const converted = convert(def, raw, ctx);
      if (!converted.ok) {
        skip('invalid', converted.detail);
        continue;
      }
      const { value } = converted;
      if (typeof value === 'string' && value === '' && deepEqual(def.default, '')) {
        skip('unchanged', 'The value is blank.');
        continue;
      }
      const problem = validateSettingValue(settingKey, value);
      if (problem) {
        skip('invalid', problem);
        continue;
      }
      const inspection = ctx.settings.inspect(settingKey);
      if (inspection.workspace !== undefined) {
        skip(deepEqual(inspection.workspace, value) ? 'unchanged' : 'already-set');
        continue;
      }
      if (deepEqual(inspection.effective, value)) {
        skip('unchanged');
        continue;
      }
      let note: string | undefined;
      if (PATH_SETTINGS.has(settingKey) && typeof value === 'string' && /[\\/]/.test(value)) {
        if (!(await ctx.pathExists(value))) note = 'This path does not exist on this machine.';
      }
      out.settings.push({ key: settingKey, value, source, ...(note ? { note } : {}) });
      continue;
    }

    const stateField = stateFields[option];
    if (stateField !== undefined) {
      const state = stateValue(stateField.type, raw);
      if (!state.ok) {
        skip('invalid', state.detail);
        continue;
      }
      const current = ctx.state.get(stateField.key);
      if (deepEqual(current, state.value)) {
        skip('unchanged');
        continue;
      }
      if (!deepEqual(current, STATE[stateField.key].default)) {
        skip('already-set');
        continue;
      }
      out.state.push({ key: stateField.key, value: state.value, source });
      continue;
    }

    const reason = NO_COUNTERPART[option];
    if (file === 'project' && reason !== undefined) skip('no-counterpart', reason);
    else skip('unknown', 'The option is not known to this version of Acadus.');
  }

  if (file === 'project' && (agentsHandled.path || agentsHandled.version)) {
    planAgentsConnected(component, ctx, out);
  }
}

function stateValue(type: StateType, raw: IdeaValue): Converted {
  if (typeof raw !== 'string') return { ok: false, detail: 'The option holds a list or a map.' };
  if (type === 'string') return { ok: true, value: raw.trim() };
  const text = raw.trim().toLowerCase();
  if (text === 'true' || text === 'false') return { ok: true, value: text === 'true' };
  return { ok: false, detail: `"${raw}" is not true or false.` };
}

/** `knowledgeBaseAgentsConnectedPath` and `...Version` become one state value. */
function planAgentsConnected(
  component: IdeaComponent,
  ctx: PlanContext,
  out: { state: PlannedState[]; skipped: SkippedItem[] },
): void {
  const key: StateKey = 'acadus.kb.agentsConnected';
  const text = (option: string): string | undefined => {
    const raw = component.options.get(option);
    return typeof raw === 'string' ? expandMacros(raw, ctx).trim() : undefined;
  };
  const current = ctx.state.get(key);
  const next = {
    path: text(AGENTS_PATH) ?? current.path,
    version: text(AGENTS_VERSION) ?? current.version,
  };
  const source: Source = { file: 'project', option: AGENTS_PATH };
  if (deepEqual(current, next)) {
    out.skipped.push({ source, reason: 'unchanged' });
  } else if (!deepEqual(current, STATE[key].default)) {
    out.skipped.push({ source, reason: 'already-set' });
  } else {
    out.state.push({ key, value: next, source });
  }
}

/**
 * What importing the PyCharm project files would write (decision L2). Pure apart from `pathExists`: it
 * reads nothing itself and writes nothing. Settings are for the workspace folder (`.vscode/settings.json`),
 * state for the workspace. Values that equal what VS Code has are skipped, as are values the workspace sets
 * differently; the import adds and never overwrites.
 */
export async function buildImportPlan(files: IdeaFiles, ctx: PlanContext): Promise<ImportPlan> {
  const out = {
    settings: [] as PlannedSetting[],
    state: [] as PlannedState[],
    skipped: [] as SkippedItem[],
  };
  const problems: string[] = [];
  const filesFound: IdeaFileId[] = [];
  for (const file of Object.keys(IDEA_FILES) as IdeaFileId[]) {
    const text = files[file];
    if (text === undefined || text === null) continue;
    filesFound.push(file);
    const parsed = parseIdeaState(text);
    if (!parsed.ok) {
      problems.push(`${IDEA_FILES[file].path} could not be read: ${parsed.error}`);
      continue;
    }
    const component = parsed.components.get(IDEA_FILES[file].component);
    if (!component) continue;
    await planComponent(file, component, ctx, out);
  }
  return { ...out, problems, filesFound };
}

/** The readable lines of a plan for the confirmation: one `key = value` line per item. */
export function describePlan(plan: ImportPlan): string[] {
  const lines: string[] = [];
  if (plan.settings.length > 0) {
    lines.push('Workspace settings (.vscode/settings.json):');
    for (const item of plan.settings) {
      lines.push(
        `  ${item.key} = ${displayValue(item.value)}${item.note ? ` (${item.note})` : ''}`,
      );
    }
  }
  if (plan.state.length > 0) {
    lines.push('Remembered for this workspace:');
    for (const item of plan.state) lines.push(`  ${item.key} = ${displayValue(item.value)}`);
  }
  const count = (reason: SkipReason) => plan.skipped.filter((s) => s.reason === reason).length;
  const notes = [
    [count('unchanged'), 'already match VS Code'],
    [count('already-set'), 'differ from values this workspace already sets'],
    [count('invalid'), 'are not valid'],
    [count('user-level'), 'belong in user settings'],
    [count('no-counterpart'), 'have no counterpart in VS Code'],
    [count('unknown'), 'are not known'],
  ] as const;
  const skipped = notes.filter(([n]) => n > 0).map(([n, text]) => `${n} ${text}`);
  if (skipped.length > 0) lines.push(`Skipped: ${skipped.join('; ')}.`);
  return lines;
}
