import type {
  GetStartedStep,
  OverviewFeature,
  OverviewLink,
  OverviewState,
} from '@acadus/webview-ui/views/overview/protocol';
import { OPEN_FILE_COMMAND } from '../commandIds';
import { countProject } from '../model/provenance';
import type { ProjectSnapshot } from '../ProjectModel';

/** What the Overview shows beyond the graph, read by the controller from settings, state and services. */
export interface OverviewInputs {
  readonly snapshot: ProjectSnapshot;
  /** `.acadus/manifest.yaml` exists. */
  readonly hasManifest: boolean;
  readonly templateName: string;
  readonly overleaf: {
    readonly remoteUrl: string;
    readonly lastSyncedCommit: string;
    readonly autoPullMinutes: number;
  };
  readonly mcpRunning: boolean;
  /** The port of the running server. */
  readonly mcpPort?: number | undefined;
  /** Agents that connected to the server recently (the names they gave), newest first. Empty when none did or none is known. */
  readonly mcpAgents?: readonly string[] | undefined;
  readonly onboarding: {
    readonly dismissed: boolean;
    readonly propagated: boolean;
    readonly approved: boolean;
    readonly compiled: boolean;
  };
}

/** The state of the MCP server: its port and the agents seen on it, when they are known. */
function mcpStatusText(input: OverviewInputs): string {
  const running =
    input.mcpPort === undefined
      ? 'The server is running.'
      : `The server is running on port ${input.mcpPort}.`;
  const agents = input.mcpAgents ?? [];
  return agents.length === 0
    ? `${running} No agent has connected in this window yet.`
    : `${running} Connected recently: ${agents.join(', ')}.`;
}

function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

const link = (label: string, command: string, args?: readonly unknown[]): OverviewLink =>
  args ? { label, command, args } : { label, command };

/** The state of the Overview for the inputs. Kotlin: `OverviewPanel.build`, `status`, `features`, `notSetUp`. */
export function buildOverviewState(input: OverviewInputs): OverviewState {
  if (!input.hasManifest) return { kind: 'notSetUp' };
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
    summary:
      `${plural(counts.artifacts, 'artifact')} from ${plural(counts.producers, 'producer')}, ` +
      `used ${plural(counts.bindings, 'time')} in the manuscript`,
    status,
    pdfOutOfDate: snapshot.facts.pdfCurrent === false,
    getStarted: getStartedSteps(input, counts),
    features: features(input),
  };
}

/** The seven steps, or `undefined` when the user hid them or steps 1 to 6 are done. Kotlin: `GetStartedPanel`. */
function getStartedSteps(
  input: OverviewInputs,
  counts: ReturnType<typeof countProject>,
): { steps: readonly GetStartedStep[] } | undefined {
  if (input.onboarding.dismissed) return undefined;
  const kb = input.snapshot.facts.knowledgeBase;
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
    { label: 'Approve a rewrite', done: input.onboarding.approved, optional: false },
    { label: 'Compile the PDF (LaTeX projects)', done: input.onboarding.compiled, optional: false },
    {
      label: 'Start a literature knowledge base (optional)',
      done: kb?.present === true,
      optional: true,
      link: link('Set up…', 'acadus.knowledgeBase.setUp'),
    },
  ];
  if (steps.filter((s) => !s.optional).every((s) => s.done)) return undefined;
  return { steps };
}

function features(input: OverviewInputs): OverviewFeature[] {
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

  return [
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
    {
      id: 'template',
      icon: 'layout',
      title: 'Venue templates',
      description: `Current template: ${input.templateName}. Move to another venue with an AI-reconciled diff you review hunk by hunk.`,
      links: [link('Change paper template…', 'acadus.migrateTemplate')],
      status: input.templateName,
      topic: 'templates',
    },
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
    {
      id: 'references',
      icon: 'library',
      title: 'References',
      description:
        'Add references from your Zotero libraries to the .bib file, and check that every entry is a real paper.',
      links: [
        link('Zotero library…', 'acadus.searchZoteroLibrary'),
        link('Check citations', 'acadus.checkCitations'),
      ],
      topic: 'zotero-integration',
    },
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
    {
      id: 'agents',
      icon: 'sparkle',
      title: 'AI agents',
      description: input.mcpRunning
        ? `Agents connected to Acadus's MCP server can use every Acadus action as acadus_* tools. VS Code has no built-in server, so Acadus runs its own. ${mcpStatusText(input)}`
        : 'Connect agents to give them every Acadus action as acadus_* tools. Acadus runs its own MCP server, since VS Code has no built-in one.',
      links: [
        link('Connect agents', 'acadus.mcp.connectAgents'),
        ...(input.mcpRunning ? [link('Show MCP servers', 'workbench.mcp.listServer')] : []),
        link('Skill registry…', 'acadus.openSkillRegistry'),
      ],
      status: input.mcpRunning
        ? input.mcpPort === undefined
          ? 'Server running'
          : `Server on port ${input.mcpPort}`
        : 'Not connected',
      topic: 'agents',
    },
  ];
}
