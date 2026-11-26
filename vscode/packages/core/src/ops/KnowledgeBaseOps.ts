import path from 'node:path';
import { ToolError } from '../contracts/errors';
import { NO_OPERATION, type Operation } from '../contracts/progress';
import type { AcadusWorkspace } from '../contracts/workspace';
import type { AcadusKbResult } from '../kb/AcadusKbCli';
import { KnowledgeBaseError } from '../kb/errors';
import { KbServerAccountsKey } from '../kb/KbServerAccounts';
import { KbServers } from '../kb/KbServers';
import { upstreamSource } from '../kb/KbUpstreams';
import { asArray, doubleOrNull } from '../kb/jsonAccess';
import {
  KB_SERVER_NAME,
  KnowledgeBaseServiceKey,
  type KnowledgeBasePlan,
} from '../kb/KnowledgeBaseService';
import { KbTabOpenerKey } from './seams';
import { requireAcadusProject, resolveInProject, toolError } from './support';

/** Kotlin: `KnowledgeBaseUpstreamInfo`. */
export interface KnowledgeBaseUpstreamInfo {
  name: string;
  /** The hosted knowledge base's address, or the local folder an upstream reads. */
  source: string;
  hosted: boolean;
  tokenEnv: string | null;
  pulledAt: string | null;
  stale: boolean;
  staleReason: string | null;
  papers: number | null;
  concepts: number | null;
}

/** Kotlin: `KnowledgeBaseServerInfo`. Never includes the token. */
export interface KnowledgeBaseServerInfo {
  url: string;
  /** A token is stored for this server. */
  signedIn: boolean;
  /** The server answered 401 to the stored token (expired or revoked); the token is kept until replaced. */
  tokenRejected: boolean;
  account: string | null;
  /** The hosted knowledge base of a server connection. */
  slug: string | null;
  /** The hosted knowledge base's MCP endpoint, for agents that connect to it directly. */
  mcpUrl: string | null;
}

/** Kotlin: `KnowledgeBaseInfo`. */
export interface KnowledgeBaseInfo {
  present: boolean;
  /** Project-relative folder (with a trailing slash) or, for an external knowledge base, its absolute path. */
  path: string;
  external: boolean;
  name: string | null;
  papers: number;
  openProposals: number;
  agentsConnected: boolean;
  agentsNeedReconnect: boolean;
  mcpServerName: string;
  acadusKbVersion: string | null;
  acadusKbProblem: string | null;
  nextSteps: string[];
  /** How the project reaches its knowledge base: folder, command, or server. */
  connection: string;
  /** The folder, the command and the knowledge base's path in it, or the hosted address. */
  connectionDetail: string;
  upstreams: KnowledgeBaseUpstreamInfo[];
  server: KnowledgeBaseServerInfo | null;
  /** Whether the installed acadus-kb has `contribute` (null when there is nothing to contribute to). */
  canContribute: boolean | null;
}

export interface KnowledgeBasePullUpstream {
  name: string;
  status: string;
  reason: string | null;
  papers: number | null;
  concepts: number | null;
}

export interface KnowledgeBasePullResult {
  success: boolean;
  message: string;
  upstreams: KnowledgeBasePullUpstream[];
}

export interface KnowledgeBaseContributeResult {
  success: boolean;
  supported: boolean;
  message: string;
}

export interface KnowledgeBaseSetupResult {
  knowledgeBase: KnowledgeBaseInfo;
  agentSteps: string[];
  agentError: string | null;
}

export interface KnowledgeBasePlanInfo {
  papers: number;
  cards: number;
  estimatedCostUsd: number;
  budgetUsd: number;
}

export interface KnowledgeBaseRunResult {
  success: boolean;
  status: string | null;
  message: string;
  newPapers: number | null;
  costUsd: number | null;
}

export interface KnowledgeBaseOpened {
  route: string;
}

/** The views of the web UI that `acadus_kb_open` can show; the empty one is Today. */
export const KB_VIEWS: readonly string[] = [
  '',
  'drop',
  'papers',
  'concepts',
  'challenges',
  'contradictions',
  'traverse',
  'ask',
  'review',
];

/**
 * The literature knowledge base (acadus-kb) as the actions and the editor tab use it, for agents. A refusal
 * of the service is a {@link ToolError} with its message. Kotlin: `KnowledgeBaseOps`.
 */
export class KnowledgeBaseOps {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get kb() {
    return this.workspace.get(KnowledgeBaseServiceKey);
  }

  async status(): Promise<KnowledgeBaseInfo> {
    const kb = this.kb;
    const status = await kb.status();
    const tool = await kb.tool();
    const problem = await kb.toolProblem();
    const server = await this.serverInfo(status.connection.serverSlug || undefined);
    const upstreams: KnowledgeBaseUpstreamInfo[] = status.upstreams.map((st) => ({
      name: st.upstream.name,
      source: upstreamSource(st.upstream),
      hosted: st.upstream.url !== undefined,
      tokenEnv: st.upstream.tokenEnv ?? null,
      pulledAt: st.pulledAt ?? null,
      stale: st.stale,
      staleReason: st.staleReason ?? null,
      papers: st.papers ?? null,
      concepts: st.concepts ?? null,
    }));

    const nextSteps: string[] = [];
    if (problem !== undefined) nextSteps.push(problem);
    if (!status.present && status.connection.kind !== 'folder') {
      nextSteps.push(
        `The ${status.connection.kind} connection is not complete: the user fills it in in the VS Code settings under Acadus > Literature Knowledge Base.`,
      );
    } else if (!status.present) {
      nextSteps.push(
        `This project has no knowledge base. acadus_kb_create starts one in ${await kb.displayPath()}, acadus_kb_link points at an existing one.`,
      );
    } else if (status.agentsNeedReconnect) {
      nextSteps.push(
        'Agents were connected for another project directory or acadus-kb version: call acadus_kb_connect_agents.',
      );
    } else if (!status.agentsConnected) {
      nextSteps.push(
        'Claude Code is not connected to this knowledge base yet: call acadus_kb_connect_agents.',
      );
    } else if (status.connection.kind === 'server') {
      nextSteps.push(
        `Query the hosted knowledge base with the '${KB_SERVER_NAME}' MCP server's tools; acadus_kb_open shows a record to the user.`,
      );
    } else {
      nextSteps.push(
        `Query the knowledge base with the '${KB_SERVER_NAME}' MCP server's tools (search, get, neighbors, challenges); acadus_kb_open shows a record to the user.`,
      );
    }
    if (status.present && status.openProposals > 0) {
      nextSteps.push(
        `${status.openProposals} proposal(s) wait for the user's review: acadus_kb_open with view 'review'.`,
      );
    }
    if (server?.tokenRejected === true) {
      nextSteps.push(
        "The server rejected the stored access token (expired or revoked). The user creates a new one on the server's My tokens page and enters it in the VS Code settings under Acadus > Literature Knowledge Base.",
      );
    } else if (upstreams.some((u) => u.hosted) && server?.signedIn === false) {
      nextSteps.push(
        'The project subscribes to shared knowledge bases but no access token is stored for the server: the user signs in under Settings.',
      );
    }
    const unpulled = upstreams.filter((u) => u.pulledAt === null);
    if (unpulled.length > 0) {
      nextSteps.push(
        `${unpulled.map((u) => u.name).join(', ')} ${unpulled.length === 1 ? 'has' : 'have'} not been pulled yet: call acadus_kb_pull.`,
      );
    }
    for (const u of upstreams.filter((x) => x.stale)) {
      nextSteps.push(
        `Subscription '${u.name}' is stale (${u.staleReason ?? 'the last pull could not reach it'}); its mirror is still readable. acadus_kb_pull retries it.`,
      );
    }

    return {
      present: status.present,
      path: await kb.displayPath(status.root),
      external: status.external,
      name: status.name ?? null,
      papers: status.papers,
      openProposals: status.openProposals,
      agentsConnected: status.agentsConnected,
      agentsNeedReconnect: status.agentsNeedReconnect,
      mcpServerName: KB_SERVER_NAME,
      acadusKbVersion: tool.version ?? null,
      acadusKbProblem: problem ?? null,
      nextSteps,
      connection: status.connection.kind,
      connectionDetail: status.location,
      upstreams,
      server,
      canContribute:
        upstreams.length > 0 && problem === undefined ? await kb.contributeSupported() : null,
    };
  }

  /** The server section of the status: the address, whether a token is stored and accepted. No token is read out. */
  private async serverInfo(slug: string | undefined): Promise<KnowledgeBaseServerInfo | null> {
    const url = this.kb.serverUrl();
    if (url === undefined) return null;
    const accounts = this.workspace.get(KbServerAccountsKey);
    const entry = accounts.entry(url);
    return {
      url,
      signedIn: (await accounts.resolvePat(url)) !== undefined,
      tokenRejected: entry?.rejected === true,
      account: entry?.email && entry.email.trim() !== '' ? entry.email : null,
      slug: slug ?? null,
      mcpUrl: slug === undefined ? null : `${KbServers.kbUrl(url, slug)}/mcp`,
    };
  }

  async pull(
    name: string | null,
    operation: Operation = NO_OPERATION,
  ): Promise<KnowledgeBasePullResult> {
    return this.guarded(async () => {
      const trimmed = name?.trim();
      const { result, pulls } = await this.kb.pull(trimmed ? trimmed : undefined, operation);
      const upstreams = pulls.map((p) => ({
        name: p.name,
        status: p.status,
        reason: p.reason ?? null,
        papers: p.papers ?? null,
        concepts: p.concepts ?? null,
      }));
      const failed = pulls.filter(
        (p) => p.status === 'failed' || p.status === 'offline' || p.status === 'stale',
      );
      const message = result.ok
        ? `Pulled ${pulls.length} subscription(s).`
        : failed.length > 0
          ? failed
              .map((p) => `${p.name}: ${p.status}${p.reason !== undefined ? ` (${p.reason})` : ''}`)
              .join('; ')
          : result.failureMessage();
      return { success: result.ok, message, upstreams };
    });
  }

  async contribute(
    kind: string,
    id: string,
    upstream: string,
    teamNotes: boolean,
    operation: Operation = NO_OPERATION,
  ): Promise<KnowledgeBaseContributeResult> {
    return this.guarded(async () => {
      const kb = this.kb;
      if ((await kb.tool()).problem(true) === undefined && !(await kb.contributeSupported())) {
        return {
          success: false,
          supported: false,
          message: await kb.contributeUnsupportedMessage(),
        };
      }
      const res = await kb.contribute(
        kind.trim().toLowerCase(),
        id.trim(),
        upstream.trim(),
        teamNotes,
        operation,
      );
      return {
        success: res.ok,
        supported: true,
        message: res.ok
          ? (res.string('message') ??
            "Contributed. The shared knowledge base's maintainers review it.")
          : res.failureMessage(),
      };
    });
  }

  async create(operation: Operation = NO_OPERATION): Promise<KnowledgeBaseSetupResult> {
    return this.guarded(async () => {
      await requireAcadusProject(this.workspace);
      await this.kb.create(operation);
      return this.connect(operation);
    });
  }

  async link(
    path_: string,
    operation: Operation = NO_OPERATION,
  ): Promise<KnowledgeBaseSetupResult> {
    return this.guarded(async () => {
      await requireAcadusProject(this.workspace);
      const folder = path.isAbsolute(path_) ? path_ : await resolveInProject(this.workspace, path_);
      await this.kb.link(folder);
      return this.connect(operation);
    });
  }

  async connectAgents(operation: Operation = NO_OPERATION): Promise<KnowledgeBaseSetupResult> {
    return this.guarded(async () => {
      const steps = await this.kb.connectAgents(operation);
      return { knowledgeBase: await this.status(), agentSteps: steps, agentError: null };
    });
  }

  private async connect(operation: Operation): Promise<KnowledgeBaseSetupResult> {
    try {
      const steps = await this.kb.connectAgents(operation);
      return { knowledgeBase: await this.status(), agentSteps: steps, agentError: null };
    } catch (error) {
      return {
        knowledgeBase: await this.status(),
        agentSteps: [],
        agentError: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /** Shows a page in the editor tab and says which route it was. */
  async open(kind: string, id: string, subscription = ''): Promise<KnowledgeBaseOpened> {
    return this.guarded(async () => {
      const kb = this.kb;
      const route = KnowledgeBaseOps.route(kind, id);
      const wanted = subscription.trim();
      let hosted;
      if (wanted !== '') {
        hosted = (await kb.hostedKbs()).find((h) => h.slug === wanted || h.name === wanted);
        if (hosted === undefined) {
          toolError(
            `No hosted knowledge base '${wanted}'. acadus_kb_status lists the subscriptions.`,
          );
        }
      }
      // A hosted knowledge base is the server's page: no local folder and no acadus-kb run are involved.
      if (hosted === undefined && kb.connection().kind !== 'server') {
        await kb.requirePresent();
        const problem = await kb.toolProblem();
        if (problem !== undefined) toolError(problem);
      } else if (!(await kb.isPresent()) && hosted === undefined) {
        toolError('The server connection is not set up. The user fills it in under Settings.');
      }
      await this.workspace.tryGet(KbTabOpenerKey)?.openKnowledgeBase(route, hosted);
      return { route };
    });
  }

  async planSync(operation: Operation = NO_OPERATION): Promise<KnowledgeBasePlanInfo> {
    return this.guarded(async () => this.info(await this.kb.planSync(operation)));
  }

  async sync(
    budgetUsd: number | null,
    operation: Operation = NO_OPERATION,
  ): Promise<KnowledgeBaseRunResult> {
    return this.guarded(async () =>
      this.result(await this.kb.sync(this.budget(budgetUsd), operation)),
    );
  }

  async planAdd(
    items: readonly string[],
    operation: Operation = NO_OPERATION,
  ): Promise<KnowledgeBasePlanInfo> {
    return this.guarded(async () =>
      this.info(await this.kb.planAdd(await this.resolveItems(items), operation)),
    );
  }

  async add(
    items: readonly string[],
    budgetUsd: number | null,
    operation: Operation = NO_OPERATION,
  ): Promise<KnowledgeBaseRunResult> {
    return this.guarded(async () =>
      this.result(
        await this.kb.add(await this.resolveItems(items), this.budget(budgetUsd), operation),
      ),
    );
  }

  /** An agent may lower the configured budget for one run, never raise it. */
  budget(requested: number | null): number {
    const configured = this.kb.budget();
    return requested !== null && requested > 0 ? Math.min(requested, configured) : configured;
  }

  private info(plan: KnowledgeBasePlan): KnowledgeBasePlanInfo {
    return {
      papers: plan.papers,
      cards: plan.cards,
      estimatedCostUsd: plan.estimatedCostUsd,
      budgetUsd: this.kb.budget(),
    };
  }

  private result(res: AcadusKbResult): KnowledgeBaseRunResult {
    const newPapers = res.json?.['new_papers'];
    return {
      success: res.ok,
      status: res.status ?? null,
      message: res.ok ? 'Finished.' : res.failureMessage(),
      newPapers: Array.isArray(newPapers) ? asArray(newPapers).length : null,
      costUsd: doubleOrNull(res.json?.['cost_usd']) ?? null,
    };
  }

  /** DOIs, arXiv ids, and URLs pass through; anything else that names a project file becomes its path. */
  private async resolveItems(items: readonly string[]): Promise<string[]> {
    const cleaned = items.map((i) => i.trim()).filter((i) => i !== '');
    if (cleaned.length === 0) {
      toolError('Pass at least one DOI, arXiv id, URL, or project file (.pdf, .bib, .txt).');
    }
    const fs = this.workspace.platform.fs;
    const resolved: string[] = [];
    for (const item of cleaned) {
      if (item.startsWith('10.') || item.startsWith('http://') || item.startsWith('https://')) {
        resolved.push(item);
        continue;
      }
      const file = await resolveInProject(this.workspace, item);
      resolved.push((await fs.stat(file)) !== undefined ? file : item);
    }
    return resolved;
  }

  private async guarded<T>(block: () => Promise<T>): Promise<T> {
    try {
      return await block();
    } catch (error) {
      if (error instanceof KnowledgeBaseError) {
        throw new ToolError(error.message || 'The knowledge base operation failed.');
      }
      throw error;
    }
  }

  /** The web UI's hash route for a record or view. */
  static route(kind: string, id: string): string {
    const k = kind.trim().toLowerCase();
    const value = id.trim();
    switch (k) {
      case '':
      case 'today':
        return '';
      case 'paper':
      case 'concept':
      case 'challenge': {
        if (value === '') toolError(`Pass the ${k}'s id.`);
        // A claim id opens its paper.
        return `${k}/${k === 'paper' ? (value.split('#')[0] ?? value) : value}`;
      }
      case 'view': {
        const view = value.replace(/^#/, '').replace(/^\//, '');
        if (!KB_VIEWS.includes(view)) {
          toolError(`Unknown view '${value}'. Use one of: ${KB_VIEWS.join(', ')}.`);
        }
        return view;
      }
      default:
        return toolError(`Unknown kind '${kind}'. Use paper, concept, challenge, or view.`);
    }
  }
}
