import type { Resources } from '../contracts';

/** The bundled list of features, a copy of `jetbrains/src/main/resources/setup/features.json`. */
export const FEATURES_RESOURCE = 'setup/features.json';

/**
 * What can be true of a project or a machine. A feature needs some of these, and counts as in use when some of
 * them hold. Kotlin: `SetupFact`.
 */
export const SETUP_FACTS = [
  /** `.acadus/manifest.yaml` exists. */
  'project',
  /** The manuscript is set up for tracked values: `acadus.sty` is there, or a `.tex` file uses it. */
  'tracked-manuscript',
  /** A `.tex` file exists. */
  'manuscript',
  /** A `.bib` file exists. */
  'bibliography',
  /** The LaTeX engine of the settings is installed. */
  'latex',
  /** The acadus-kb program is installed. */
  'acadus-kb',
  /** The project has a knowledge base. */
  'knowledge-base',
  /** The acadus-exp program is installed. */
  'acadus-exp',
  /** An experiment is declared in `.acadus/experiments/`. */
  'experiments',
  /** An Overleaf project is connected. */
  'overleaf',
  /** The AI backend for rewrites is set and its program or address is known. */
  'rewriter',
  /** Accepted text rules exist. */
  'rules',
] as const;

export type SetupFact = (typeof SETUP_FACTS)[number];

/** A command of VS Code. */
export interface VsCodeAction {
  readonly label: string;
  readonly command: string;
}

/** An action id of the JetBrains plugin. */
export interface JetBrainsAction {
  readonly label: string;
  readonly action: string;
}

/** What a feature may be missing. */
export interface SetupNeed {
  /** Completes "Needs ...". */
  readonly text: string;
  /** The feature's own start action notices that this is missing and helps with it. */
  readonly startFixes?: boolean;
  /** What to run to get it, per surface. */
  readonly fix?: {
    readonly vscode?: VsCodeAction;
    readonly jetbrains?: JetBrainsAction;
    readonly cli?: string;
  };
}

export interface SetupFeature {
  readonly id: string;
  /** `job`: an answer to the first question. `more`: listed under "Also available" only. */
  readonly group: 'job' | 'more';
  readonly title: string;
  readonly summary: string;
  readonly needs: readonly SetupFact[];
  /** In use when there is at least one and all hold. */
  readonly inUse: readonly SetupFact[];
  /** The documentation topic. */
  readonly topic: string;
  readonly vscode: { readonly start: VsCodeAction; readonly open?: VsCodeAction };
  readonly jetbrains: { readonly start: JetBrainsAction; readonly open?: JetBrainsAction };
  /** The command line that starts it. */
  readonly cli: string;
  /** What a coding agent does. */
  readonly agent: string;
}

export interface SetupCatalogue {
  readonly question: string;
  readonly hint: string;
  readonly alsoAvailable: string;
  readonly needs: Readonly<Partial<Record<SetupFact, SetupNeed>>>;
  readonly features: readonly SetupFeature[];
}

export type FeatureState =
  | { readonly kind: 'ready' }
  | { readonly kind: 'in_use' }
  | { readonly kind: 'needs'; readonly fact: SetupFact; readonly need: SetupNeed };

/** The state of `feature` when `facts` hold: in use, else what it lacks first, else ready. Kotlin: `SetupCatalogue.state`. */
export function featureState(
  catalogue: SetupCatalogue,
  feature: SetupFeature,
  facts: ReadonlySet<SetupFact>,
): FeatureState {
  if (feature.inUse.length > 0 && feature.inUse.every((fact) => facts.has(fact)))
    return { kind: 'in_use' };
  const fact = feature.needs.find((need) => !facts.has(need));
  if (fact === undefined) return { kind: 'ready' };
  return { kind: 'needs', fact, need: catalogue.needs[fact] ?? { text: fact } };
}

/** `Ready`, `In use` or `Needs acadus-kb`. Kotlin: `SetupCatalogue.stateText`. */
export function featureStateText(state: FeatureState): string {
  switch (state.kind) {
    case 'ready':
      return 'Ready';
    case 'in_use':
      return 'In use';
    case 'needs':
      return `Needs ${state.need.text}`;
  }
}

export async function loadSetupCatalogue(resources: Resources): Promise<SetupCatalogue> {
  return JSON.parse(await resources.readText(FEATURES_RESOURCE)) as SetupCatalogue;
}
