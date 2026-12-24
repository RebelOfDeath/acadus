import { type Operation, serviceKey } from '../contracts';
import {
  KB_INSTALL_COMMAND,
  KB_MIN_VERSION,
  KB_MIN_VERSION_SERVER,
  type AcadusKbResult,
  isVersionAtLeast,
} from './AcadusKbCli';
import type { KbConnection } from './KbConnection';
import type { KbServerKb } from './KbServerClient';
import { KbServers } from './KbServers';
import type { KbUpstream } from './KbUpstreams';
import type { KbWebServer } from './KbWebServerRegistry';
import type { CiteCheckReport } from './CiteCheckReport';
import type { SubmissionReport, SubmissionVenues } from './SubmissionReport';
import type { JsonObject } from './jsonAccess';

/** One subscription and the state of its mirror, read from the files acadus-kb leaves in `.acadus-kb/upstreams/`. */
export interface KbUpstreamState {
  readonly upstream: KbUpstream;
  readonly pulledAt: string | undefined;
  readonly stale: boolean;
  readonly staleReason: string | undefined;
  readonly papers: number | undefined;
  readonly concepts: number | undefined;
}

/** Where this project's knowledge base is, and what state it is in. Cheap: no process runs. Kotlin: `KnowledgeBaseStatus`. */
export interface KnowledgeBaseStatus {
  /** Absolute path of the folder. For a command or server connection, the connection's description. */
  readonly root: string;
  /** Project-relative path (with `/`) for an in-project knowledge base, `undefined` for an external one. */
  readonly relativePath: string | undefined;
  readonly present: boolean;
  readonly name: string | undefined;
  readonly papers: number;
  readonly openProposals: number;
  readonly agentsConnected: boolean;
  /** Agents were connected, but for another project directory or another acadus-kb version. */
  readonly agentsNeedReconnect: boolean;
  readonly connection: KbConnection;
  /** Where the knowledge base is, for display: the folder, the command, or the hosted address. */
  readonly location: string;
  /** The personal knowledge base's subscriptions, with what the last pull left behind. */
  readonly upstreams: readonly KbUpstreamState[];
  /** True when the folder lies outside the project (a linked knowledge base). */
  readonly external: boolean;
}

/** A hosted knowledge base the extension can open: the server's address, the slug, and the name to show. Kotlin: `HostedKb`. */
export interface HostedKb {
  readonly server: string;
  readonly slug: string;
  readonly name: string;
}

/** `<server>/kb/<slug>`. */
export function hostedKbUrl(kb: HostedKb): string {
  return KbServers.kbUrl(kb.server, kb.slug);
}

/** What `acadus-kb pull` said about one upstream. */
export interface UpstreamPull {
  readonly name: string;
  readonly status: string;
  readonly reason: string | undefined;
  readonly papers: number | undefined;
  readonly concepts: number | undefined;
}

/**
 * The installed acadus-kb, or why it cannot be used. `prefix` is the command that reaches it when it runs
 * in a container or on another host (empty for a local install). Kotlin: `KnowledgeBaseTool`.
 */
export class KnowledgeBaseTool {
  constructor(
    readonly executable: string | undefined,
    readonly version: string | undefined,
    readonly prefix: readonly string[] = [],
  ) {}

  /**
   * Whether this version is recent enough. A project that uses one local knowledge base needs 1.1.0; one
   * that connects to a server or subscribes to shared knowledge bases needs 2.0.0 (`serverFeatures`).
   */
  usable(serverFeatures = false): boolean {
    return (
      this.executable !== undefined &&
      this.version !== undefined &&
      isVersionAtLeast(this.version, serverFeatures ? KB_MIN_VERSION_SERVER : KB_MIN_VERSION)
    );
  }

  problem(serverFeatures = false): string | undefined {
    if (this.executable === undefined) {
      return `acadus-kb is not installed. Install it with \`${KB_INSTALL_COMMAND}\`, or set its path in the acadus.knowledgeBase.executablePath setting.`;
    }
    if (this.version === undefined) {
      return `acadus-kb at ${[...this.prefix, this.executable].join(' ')} does not run (\`acadus-kb --version\` failed).`;
    }
    if (!this.usable(serverFeatures) && serverFeatures) {
      return `acadus-kb ${this.version} is too old for a server connection or subscriptions; they need ${KB_MIN_VERSION_SERVER} or later. Upgrade with \`uv tool upgrade acadus-kb\`.`;
    }
    if (!this.usable(serverFeatures)) {
      return `acadus-kb ${this.version} is too old; Acadus needs ${KB_MIN_VERSION} or later. Upgrade with \`uv tool upgrade acadus-kb\`.`;
    }
    return undefined;
  }
}

/** What a sync or an add would do, from acadus-kb's own `--plan`. */
export interface KnowledgeBasePlan {
  readonly papers: number;
  readonly cards: number;
  readonly estimatedCostUsd: number;
  readonly raw: JsonObject | undefined;
}

/** One idea of the list, for a chooser. */
export interface KbIdeaRow {
  readonly id: string;
  readonly title: string;
  readonly type: string;
  readonly status: string;
  readonly version: number;
}

/** A started session: its id and whether the seed was stored with it (only with {@link KnowledgeBaseService.sessionSeedSupported}). */
export interface StartedSession {
  readonly id: string;
  readonly seeded: boolean;
  readonly raw: AcadusKbResult;
}

/**
 * This project's acadus-kb knowledge base: one personal knowledge base, reached as a local folder, through
 * a command prefix, or as a hosted knowledge base on an org server, plus the shared knowledge bases it
 * subscribes to (`[[upstreams]]` in its `acadus-kb.toml`). Resolves where it lives, runs the CLI against it
 * with an explicit `--kb`, and holds this workspace's lease on the shared web server. Nothing here runs
 * unless a feature asks for it, and a project with no server configured behaves as it did before servers.
 *
 * Every refusal is a {@link KnowledgeBaseError} with a message for the person; callers show it as it is.
 * Kotlin: `engine/kb/KnowledgeBaseService.kt`.
 */
export interface KnowledgeBaseService {
  // --- Location and status ---
  /** The project folder. */
  baseDir(): string;
  /** The external path a user linked wins; otherwise `acadus.knowledge-base.path` under the project. */
  root(): Promise<string>;
  /** How this project reaches its knowledge base; a folder unless the settings say otherwise. */
  connection(): KbConnection;
  /** The org server this project signs in to, if one is set. */
  serverUrl(): string | undefined;
  isPresent(): Promise<boolean>;
  status(): Promise<KnowledgeBaseStatus>;
  /** `<relative>/` for an in-project folder, the absolute path for an external one, or the connection's description. */
  displayPath(root?: string): Promise<string>;
  /** The folder, after checking that a local folder connection holds a knowledge base. */
  requirePresent(): Promise<string>;

  // --- The installed acadus-kb ---
  /** The installed acadus-kb; runs `--version` once per executable per session. */
  tool(): Promise<KnowledgeBaseTool>;
  /** Whether this project uses what only acadus-kb 2.0.0 has: a server connection, or subscriptions. */
  needsServerFeatures(): Promise<boolean>;
  /** Why the installed acadus-kb cannot serve this project, or `undefined`. */
  toolProblem(): Promise<string | undefined>;
  /** The executable, after checking its version against what this project needs. */
  requireTool(serverFeatures?: boolean): Promise<string>;

  // --- Citation check ---
  /** The acadus-kb on this machine, whatever the connection: `cite-check` reads a file of this project, which a command prefix would not see. */
  localTool(): Promise<KnowledgeBaseTool>;
  /** Why Check Citations cannot run here (acadus-kb missing, not running, or without `cite-check`), or `undefined`. */
  citeCheckProblem(): Promise<string | undefined>;

  /** Why Check Before Submission cannot run here (acadus-kb missing, not running, or without `submit-check`). */
  submitCheckProblem(): Promise<string | undefined>;

  /** The venues acadus-kb has rules for, with the one whose style `tex` loads. */
  submissionVenues(tex: string, operation?: Operation): Promise<SubmissionVenues>;

  /** `acadus-kb submit-check` on `tex`, with the acadus-kb of this machine. Findings are a report like any other. */
  submitCheck(
    tex: string,
    options?: { venue?: string; offline?: boolean },
    operation?: Operation,
  ): Promise<SubmissionReport>;
  /**
   * Runs `acadus-kb cite-check` on `bib`, with the project's knowledge base (`--kb`) when it is a local folder
   * that exists, so entries also say whether the paper is in it. `only` limits the check to those citation keys
   * and `offline` switches the network off. Exit code 1 (problems found) is a report like any other; a usage
   * error, a missing acadus-kb, or output that is no report rejects with a `KnowledgeBaseError`. Cancelling
   * the operation stops the process and rejects with a `CancelledError`. Kotlin: `KnowledgeBaseService.checkCitations`.
   */
  checkCitations(
    bib: string,
    options?: { offline?: boolean; only?: readonly string[] },
    operation?: Operation,
  ): Promise<CiteCheckReport>;

  // --- Subscriptions and tokens ---
  /** The `[[upstreams]]` of this project's personal knowledge base folder; empty for any other connection. */
  upstreams(): Promise<KbUpstream[]>;
  /** The upstreams that point at a hosted knowledge base on `server`. */
  subscriptionsOn(server: string): Promise<KbUpstream[]>;
  /**
   * Subscribes the personal knowledge base to the hosted knowledge bases `kbs` of `server`, then lets
   * `acadus-kb upstreams` check the file and puts the original text back if acadus-kb refuses it. Returns
   * the entries it added; a knowledge base already subscribed is left alone.
   */
  subscribe(
    server: string,
    kbs: readonly KbServerKb[],
    operation?: Operation,
  ): Promise<KbUpstream[]>;
  /** Removes the subscriptions named `names` (their mirrors are deleted by the next `pull`). */
  unsubscribe(names: readonly string[], operation?: Operation): Promise<void>;
  /**
   * The access tokens the upstreams need, as `token_env` name to token. Only upstreams on a server the user
   * signed in to get one, and only where a token may travel. For a child process's environment, never its arguments.
   */
  tokenEnvironment(upstreams?: readonly KbUpstream[]): Promise<Record<string, string>>;

  // --- Hosted knowledge bases ---
  /** The hosted knowledge base of a server connection, or `undefined` for any other connection. */
  defaultHosted(): HostedKb | undefined;
  /** Every hosted knowledge base this project can open: its own, if hosted, and the subscribed ones. */
  hostedKbs(): Promise<HostedKb[]>;
  /**
   * The token the tab needs for `kb`, after `/api/me` confirmed that the server accepts it. A 401 flags the
   * server and says so.
   */
  hostedAccess(kb: HostedKb): Promise<string>;
  /** Asks the CLI whether the knowledge base answers: `kind show`, through the command prefix. */
  probe(operation?: Operation): Promise<AcadusKbResult>;

  // --- Pull and contribute ---
  /** `acadus-kb pull [name]`: fetches each upstream's snapshot into the local mirror. */
  pull(
    name?: string,
    operation?: Operation,
  ): Promise<{ result: AcadusKbResult; pulls: UpstreamPull[] }>;
  /** Whether the installed acadus-kb has `contribute`; probed once per executable per session. */
  contributeSupported(): Promise<boolean>;
  contributeUnsupportedMessage(): Promise<string>;
  /** `acadus-kb contribute <kind> <id> --to <upstream>`: sends a paper or a concept to a shared knowledge base. */
  contribute(
    kind: string,
    id: string,
    upstream: string,
    teamNotes: boolean,
    operation?: Operation,
  ): Promise<AcadusKbResult>;

  // --- Ideation: results ---
  /** Whether the knowledge base is a local folder, the only connection a run export can reach. */
  canRecordResults(): boolean;
  /** Why a result cannot be recorded for this connection, or `undefined` when it can. */
  recordResultProblem(): Promise<string | undefined>;
  /** `acadus-kb ideation result add --run=<export> --outcome=... --statement=... [--tests=IDEA@N]`. */
  recordResult(
    exportFile: string,
    outcome: string,
    statement: string,
    tests: string | undefined,
    operation?: Operation,
  ): Promise<AcadusKbResult>;
  /** `acadus-kb ideation result add` with arguments the caller built (an experiment's printed command). */
  recordResultWithArgs(addArgs: readonly string[], operation?: Operation): Promise<AcadusKbResult>;

  // --- Ideation: ideas, trajectory, sessions ---
  /** Why ideas cannot be read for this connection, or `undefined`. */
  ideationProblem(): Promise<string | undefined>;
  /** `acadus-kb ideation list`, newest change first as acadus-kb returns it. */
  ideas(limit?: number, operation?: Operation): Promise<KbIdeaRow[]>;
  /**
   * Runs `acadus-kb <args>` on this project's knowledge base with `-q`, through the connection's prefix, with
   * the default timeout of ideation calls (300 s) unless `timeoutMs` says otherwise. Rejects with a
   * `KnowledgeBaseError` when acadus-kb is missing or too old, or the knowledge base is not there; a command
   * that fails is a result. Kotlin: `KnowledgeBaseService.run` (private there).
   */
  runCommand(
    args: readonly string[],
    operation?: Operation,
    timeoutMs?: number,
  ): Promise<AcadusKbResult>;
  /** The program the setting names, resolved on `PATH` and in `~/.local/bin`, without asking for its version; `undefined` when none resolves. */
  resolvedExecutable(): Promise<string | undefined>;
  /** Whether the installed acadus-kb has `serve mcp --read-only`. */
  mcpReadOnlySupported(): Promise<boolean>;
  /** What `acadus-kb ideation trajectory ID` answered, whole. Throws when the idea is not in this knowledge base. */
  ideaTrajectory(id: string, operation?: Operation): Promise<JsonObject>;
  /** `acadus-kb ideation result show ID`, whole; `undefined` when acadus-kb has no such result or cannot say. */
  resultDetails(resultId: string, operation?: Operation): Promise<JsonObject | undefined>;
  /** Whether `ideation session new` takes `--seed`, read from its help once per executable. */
  sessionSeedSupported(): Promise<boolean>;
  /** `acadus-kb ideation session new --title TITLE`, with `--seed` when acadus-kb takes it. Costs nothing. */
  startSession(title: string, seed?: string, operation?: Operation): Promise<StartedSession>;
  /** `ideation say --plan`: the estimate for a turn, in US dollars; `undefined` when acadus-kb gave none. */
  sayEstimateUsd(session: string, text: string, operation?: Operation): Promise<number | undefined>;
  /** `ideation say SESSION TEXT`: stores the turn, calls a model for the reply, and files suggestions. This costs money. */
  say(session: string, text: string, operation?: Operation): Promise<AcadusKbResult>;

  // --- Setup ---
  /** `acadus-kb init` at the configured in-project path. Returns the folder. */
  create(operation?: Operation): Promise<string>;
  /** Points this project at an existing knowledge base folder. */
  link(folder: string): Promise<void>;
  /** Gives Claude Code this project's knowledge base and no other. Returns the steps that were taken. */
  connectAgents(operation?: Operation): Promise<string[]>;

  // --- Sync and add ---
  planSync(operation?: Operation): Promise<KnowledgeBasePlan>;
  /** Runs a sync that stops starting model calls at `budgetUsd` (default: the setting). */
  sync(budgetUsd?: number, operation?: Operation): Promise<AcadusKbResult>;
  planAdd(items: readonly string[], operation?: Operation): Promise<KnowledgeBasePlan>;
  /** Adds papers; an item that likely duplicates one already there is skipped. */
  add(items: readonly string[], budgetUsd?: number, operation?: Operation): Promise<AcadusKbResult>;
  /** The configured budget per sync or add (above 0; invalid values read as 5). */
  budget(): number;

  // --- Web server ---
  /** This workspace's lease on the knowledge base's web server, started on first use and shared with other workspaces. */
  webServer(operation?: Operation): Promise<KbWebServer>;
  /** Gives up this workspace's lease; the server stops when no other workspace holds one. */
  releaseWebServer(): Promise<void>;

  dispose(): void;
}

export const KnowledgeBaseServiceKey = serviceKey<KnowledgeBaseService>('acadus.knowledgeBase');

/** The heading of the section Connect Agents appends to `CLAUDE.md`. */
export const CLAUDE_MD_HEADING = '## Literature knowledge base';
/** The name of the MCP server in every project, so the skill's tool names are stable. */
export const KB_SERVER_NAME = 'acadus-kb';
/** The file that marks a folder as a knowledge base. */
export const KB_CONFIG_FILE = 'acadus-kb.toml';
