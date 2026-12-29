import type { FeatureStatus, SetupStatus } from '@acadus/core';
import { featureStateText } from '@acadus/core';
import type {
  AvailableFeature,
  GetStartedStep,
  OverviewFeature,
  OverviewLink,
  OverviewState,
} from '@acadus/webview-ui/views/overview/protocol';
import { OPEN_FILE_COMMAND } from '../commandIds';
import { countProject } from '../model/provenance';
import type { ProjectSnapshot } from '../ProjectModel';
import { featureAction } from '../../setup/actions';

/** What the Overview shows beyond the graph, read by the controller from settings, state and services. */
export interface OverviewInputs {
  readonly snapshot: ProjectSnapshot;
  /** `.acadus/manifest.yaml` exists. */
  readonly hasManifest: boolean;
  /** The shared list of features with the state of each in this folder. */
  readonly setup: SetupStatus;
  readonly templateName: string;
  readonly overleaf: {
    readonly remoteUrl: string;
    readonly lastSyncedCommit: string;
    readonly autoPullMinutes: number;
  };
  /** The port of the running MCP server. */
  readonly mcpPort?: number | undefined;
  /** Agents that connected to the server recently (the names they gave), newest first. */
  readonly mcpAgents?: readonly string[] | undefined;
  readonly onboarding: {
    readonly dismissed: boolean;
    readonly propagated: boolean;
    readonly approved: boolean;
    readonly compiled: boolean;
  };
}

function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

const link = (label: string, command: string, args?: readonly unknown[]): OverviewLink =>
  args ? { label, command, args } : { label, command };

/** A codicon for each feature of the shared list. */
const FEATURE_ICONS: Readonly<Record<string, string>> = {
  numbers: 'graph',
  references: 'library',
  figures: 'symbol-ruler',
  slides: 'preview',
  papers: 'book',
  experiments: 'beaker',
  overleaf: 'cloud-upload',
  pdf: 'file-pdf',
  zotero: 'references',
  rewrites: 'edit',
  rules: 'checklist',
  comments: 'comment-discussion',
  template: 'layout',
  submission: 'pass',
  ideas: 'lightbulb',
  agents: 'sparkle',
};

export const featureIcon = (id: string): string => FEATURE_ICONS[id] ?? 'circle-outline';

function availableFeature({ feature, state }: FeatureStatus): AvailableFeature {
  const action = featureAction(feature, state);
  return {
    id: feature.id,
    icon: featureIcon(feature.id),
    title: feature.title,
    summary: feature.summary,
    status: featureStateText(state),
    ...(action ? { link: link(action.label, action.command) } : {}),
    topic: feature.topic,
  };
}

/** A feature in use that needs no more than its name and the command that opens it. */
function plainFeature({ feature, state }: FeatureStatus): OverviewFeature {
  const action = featureAction(feature, state);
  return {
    id: feature.id,
    icon: featureIcon(feature.id),
    title: feature.title,
    description: feature.summary,
    links: action ? [link(action.label, action.command)] : [],
    topic: feature.topic,
  };
}

const inUse = (setup: SetupStatus): FeatureStatus[] =>
  setup.features.filter((each) => each.state.kind === 'in_use');

/** The agents that use this window's MCP server. Without one, the shared list offers to connect some. */
function agentsRow(input: OverviewInputs): OverviewFeature | undefined {
  const agents = input.mcpAgents ?? [];
  if (agents.length === 0) return undefined;
  const at = input.mcpPort === undefined ? '' : ` on port ${input.mcpPort}`;
  return {
    id: 'agents',
    icon: featureIcon('agents'),
    title: 'Coding agents',
    description: `Agents use every Acadus action as acadus_* tools through the server of this window${at}. Connected recently: ${agents.join(', ')}.`,
    links: [
      link('Connect agents', 'acadus.mcp.connectAgents'),
      link('Show MCP servers', 'workbench.mcp.listServer'),
      link('Skill registry…', 'acadus.openSkillRegistry'),
    ],
    status: agents.join(', '),
    topic: 'agents',
  };
}

/**
 * The first screen: the question with its answers, and the rest of the list below it. `setup` is the state of
 * the folder, or of nothing when no folder is open. Kotlin: `OverviewPanel.firstScreen`.
 */
export function buildStartState(setup: SetupStatus, folderOpen: boolean): OverviewState {
  const { catalogue } = setup;
  const open = setup.features.filter((each) => each.state.kind !== 'in_use');
  const rows = (group: 'job' | 'more'): AvailableFeature[] =>
    open
      .filter((each) => each.feature.group === group)
      .map(availableFeature)
      .map((row) => {
        if (folderOpen) return row;
        const { id, icon, title, summary, topic } = row;
        return { id, icon, title, summary, topic, status: '' };
      });
  return {
    kind: 'start',
    folderOpen,
    question: catalogue.question,
    hint: catalogue.hint,
    jobs: rows('job'),
    inUse: inUse(setup).map(plainFeature),
    alsoAvailable: catalogue.alsoAvailable,
    available: rows('more'),
  };
}

/** The state of the Overview for the inputs. Kotlin: `OverviewPanel.build`, `status`, `inUse`, `firstScreen`. */
export function buildOverviewState(input: OverviewInputs): OverviewState {
  if (!input.hasManifest) return buildStartState(input.setup, true);
  const tracked = inUse(input.setup).some((each) => each.feature.id === 'numbers');
  const { snapshot } = input;
  const counts = countProject(snapshot);
  const staleCount = snapshot.stale.filter((s) => s.reason !== 'NONE').length;
  const problems = snapshot.problems.length;

  const status: Extract<OverviewState, { kind: 'project' }>['status'] =
    problems > 0
      ? { tone: 'error', text: `${plural(problems, 'manifest problem')}; see the Issues tab` }
      : staleCount > 0
        ? {
            tone: 'warning',
            text: `${plural(staleCount, 'artifact')} out of date`,
            link: link('Regenerate all', 'acadus.regenerateAllStale'),
          }
        : counts.artifacts > 0
          ? { tone: 'ok', text: 'Every result in the manuscript is up to date' }
          : {
              tone: 'info',
              text: 'No results declared yet',
              link: link('Register a producer…', 'acadus.registerProducer'),
            };

  return {
    kind: 'project',
    name: snapshot.name,
    // A project for experiments only has no manuscript to report on.
    ...(tracked || counts.producers > 0
      ? {
          summary:
            `${plural(counts.artifacts, 'artifact')} from ${plural(counts.producers, 'producer')}, ` +
            `used ${plural(counts.bindings, 'time')} in the manuscript`,
          status,
        }
      : {}),
    pdfOutOfDate: snapshot.facts.pdfCurrent === false,
    getStarted: tracked ? getStartedSteps(input, counts) : undefined,
    features: usedFeatures(input),
    alsoAvailable: input.setup.catalogue.alsoAvailable,
    available: input.setup.features
      .filter((each) => each.state.kind !== 'in_use')
      .filter((each) => each.feature.id !== 'agents' || agentsRow(input) === undefined)
      .map((each) =>
        each.feature.id === 'template'
          ? { ...availableFeature(each), status: input.templateName }
          : availableFeature(each),
      ),
  };
}

/**
 * The steps to the first tracked number, or `undefined` when the user hid them or the required ones are done.
 * Approving a rewrite and compiling are optional: a value can change without either. Kotlin: `GetStartedPanel`.
 */
function getStartedSteps(
  input: OverviewInputs,
  counts: ReturnType<typeof countProject>,
): { steps: readonly GetStartedStep[] } | undefined {
  if (input.onboarding.dismissed) return undefined;
  const steps: GetStartedStep[] = [
    {
      label: 'Initialize the project',
      done: input.hasManifest,
      optional: false,
      link: link('Initialize…', 'acadus.initializeProject'),
    },
    {
      label: 'Register a producer',
      done: counts.producers > 0,
      optional: false,
      link: link('Register…', 'acadus.registerProducer'),
    },
    { label: 'Bind a value in the manuscript', done: counts.bindings > 0, optional: false },
    {
      label: 'Regenerate (run a producer)',
      done: input.onboarding.propagated,
      optional: false,
      link: link('Regenerate', 'acadus.regenerateAllStale'),
    },
    { label: 'Approve a rewrite (optional)', done: input.onboarding.approved, optional: true },
    {
      label: 'Compile the PDF (optional)',
      done: input.onboarding.compiled,
      optional: true,
      link: link('Compile', 'acadus.compile'),
    },
  ];
  if (steps.filter((s) => !s.optional).every((s) => s.done)) return undefined;
  return { steps };
}

/**
 * The rows of the features in use, in the order of the shared list. Tracked numbers, Overleaf and the knowledge
 * base have rows of their own, with their state and more than one command.
 */
function usedFeatures(input: OverviewInputs): OverviewFeature[] {
  const rows = detailedRows(input);
  const agents = agentsRow(input);
  return [
    ...inUse(input.setup).flatMap((each) => rows[each.feature.id] ?? [plainFeature(each)]),
    ...(agents ? [agents] : []),
  ];
}

function detailedRows(input: OverviewInputs): Readonly<Record<string, OverviewFeature[]>> {
  const kb = input.snapshot.facts.knowledgeBase;
  const { overleaf } = input;
  const connected = overleaf.remoteUrl.trim() !== '';
  const overleafText = connected
    ? `Connected to ${overleaf.remoteUrl.replace('https://git.overleaf.com/', '')}, ` +
      (overleaf.lastSyncedCommit === ''
        ? 'not synced yet'
        : `last synced at ${overleaf.lastSyncedCommit.slice(0, 7)}`) +
      (overleaf.autoPullMinutes > 0 ? `, pulling every ${overleaf.autoPullMinutes} min.` : '.')
    : 'Sync the manuscript with an Overleaf project through git, with conflict review.';
  const kbText =
    kb === undefined || !kb.present
      ? 'An acadus-kb graph of the papers behind the project: concepts, claims, and open challenges, for you and your agents.'
      : `${plural(kb.papers, 'paper')} in ${kb.name ?? 'the knowledge base'}` +
        (kb.openProposals > 0 ? `, ${plural(kb.openProposals, 'proposal')} to review.` : '.');

  return {
    numbers: [
      {
        id: 'track',
        icon: 'database',
        title: 'Track results',
        description:
          'Declare which script produces each figure and number. Acadus fingerprints its inputs and marks results stale when code or data change.',
        links: [
          link('Register producer…', 'acadus.registerProducer'),
          link('Open manifest', OPEN_FILE_COMMAND, ['.acadus/manifest.yaml']),
        ],
        topic: 'declaring-artifacts',
      },
      {
        id: 'current',
        icon: 'play',
        title: 'Keep the paper current',
        description:
          'Regenerating reruns producers, writes values into acadus-values.tex, and proposes a new wording for sentences whose numbers changed.',
        links: [
          link('Regenerate stale', 'acadus.regenerateAllStale'),
          link('Use current outputs', 'acadus.propagateFromOutputs'),
        ],
        topic: 'binding-manuscript',
      },
      {
        id: 'write',
        icon: 'edit',
        title: 'Write the manuscript',
        description:
          'Bind values with \\acadusvalue{id} and figures with Bind as Figure. Every .tex file opens next to its PDF, with SyncTeX both ways.',
        links: [],
        topic: 'binding-manuscript',
      },
    ],
    overleaf: [
      {
        id: 'overleaf',
        icon: 'cloud-upload',
        title: 'Overleaf',
        description: overleafText,
        links: connected
          ? [link('Pull', 'acadus.pullFromOverleaf'), link('Push', 'acadus.pushToOverleaf')]
          : [link('Connect…', 'acadus.connectOverleaf')],
        status: connected
          ? overleaf.lastSyncedCommit === ''
            ? 'Connected, not synced yet'
            : `Synced at ${overleaf.lastSyncedCommit.slice(0, 7)}`
          : 'Not connected',
        topic: 'overleaf-sync',
      },
    ],
    papers: [
      {
        id: 'knowledge-base',
        icon: 'book',
        title: 'Knowledge base',
        description: kbText,
        links: [
          kb?.present
            ? link('Open', 'acadus.knowledgeBase.open')
            : link('Set up…', 'acadus.knowledgeBase.setUp'),
        ],
        status: kb?.present
          ? plural(kb.papers, 'paper') +
            (kb.openProposals > 0 ? `, ${plural(kb.openProposals, 'proposal')} to review` : '')
          : 'Not set up',
        topic: 'knowledge-base',
      },
    ],
  };
}
