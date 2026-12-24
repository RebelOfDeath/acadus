import path from 'node:path';
import { type AcadusConfig, AcadusConfigKey } from '../config';
import {
  type AcadusWorkspace,
  CancelledError,
  NO_OPERATION,
  type Operation,
  type PlatformServices,
  resolveSettings,
} from '../contracts';
import {
  KB_CITE_TIMEOUT_MS,
  KB_INSTALL_COMMAND,
  KB_LONG_TIMEOUT_MS,
  KB_MIN_VERSION_CITE_CHECK,
  KB_PLAN_TIMEOUT_MS,
  KB_PULL_TIMEOUT_MS,
  KB_REMOTE_EXECUTABLE,
  KB_SETUP_TIMEOUT_MS,
  type AcadusKbResult,
  type RunKbOptions,
  kbHasCommand,
  kbHelpMentions,
  isVersionAtLeast,
  kbVersion,
  resolveKbExecutable,
  runKb,
} from './AcadusKbCli';
import {
  type KbConnection,
  describeConnection,
  hostedUrlOf,
  isConnectionConfigured,
  kbConnectionKindOf,
  parseCommandPrefix,
} from './KbConnection';
import { type CiteCheckReport, parseCiteReport } from './CiteCheckReport';
import {
  type SubmissionReport,
  type SubmissionVenues,
  parseSubmissionReport,
  parseSubmissionVenues,
} from './SubmissionReport';
import { KbServerAccounts } from './KbServerAccounts';
import { KbServerClient, type KbServerKb, serverResultProblem } from './KbServerClient';
import { KbServerSession } from './KbServerSession';
import { KbServers } from './KbServers';
import { KbUpstreams, type KbUpstream } from './KbUpstreams';
import {
  type KbWebServer,
  type KbWebServerRegistry,
  sharedKbWebServers,
  webServerKey,
} from './KbWebServerRegistry';
import {
  CLAUDE_MD_HEADING,
  type HostedKb,
  KB_CONFIG_FILE,
  KB_SERVER_NAME,
  type KbIdeaRow,
  type KbUpstreamState,
  type KnowledgeBasePlan,
  type KnowledgeBaseService,
  type KnowledgeBaseStatus,
  KnowledgeBaseTool,
  type StartedSession,
  type UpstreamPull,
  hostedKbUrl,
} from './KnowledgeBaseService';
import { KnowledgeBaseError } from './errors';
import { javaDoubleToString } from '../manifest/javaDouble';
import {
  type JsonObject,
  asObject,
  contentOrNull,
  doubleOrNull,
  intOrNull,
  objectsOf,
  parseJsonObject,
  stringOrNull,
} from './jsonAccess';

export interface KnowledgeBaseServiceOptions {
  /** Where `acadus.knowledge-base.path` comes from. Default: the workspace's `AcadusConfig`. */
  config?: Pick<AcadusConfig, 'knowledgeBasePath' | 'invalidate' | 'projectConfPath'>;
  /** The server client. Default: one over the global `fetch`. */
  serverClient?: Pick<KbServerClient, 'me'>;
  /** The web servers of this extension host. Default: the shared registry. */
  webServers?: KbWebServerRegistry;
  accounts?: KbServerAccounts;
  session?: KbServerSession;
}

/** The text appended to `CLAUDE.md` by Connect Agents. `where` is `in \`<relative>/\`` or `linked from outside this repository`. */
export function claudeMdSection(where: string): string {
  return (
    `${CLAUDE_MD_HEADING}\n\n` +
    `This project has an acadus-kb knowledge base of the papers behind it, ${where}. When a question\n` +
    'touches what the literature says (claims, open challenges, disagreements, how ideas connect, what\n' +
    'to read next), or a manuscript sentence needs a citation, follow the `acadus-kb` skill\n' +
    `(\`.claude/skills/acadus-kb/SKILL.md\`) and use the \`${KB_SERVER_NAME}\` MCP tools. Cite claims as\n` +
    '`[[<paper_id>#cN]]`. Never edit files in the knowledge base folder directly; adding papers and\n' +
    "syncing are the user's commands (the Acadus knowledge base actions, or `acadus-kb add` and `sync`).\n"
  );
}

/**
 * `conf` with `acadus.knowledge-base.path` set: a dotted line is replaced, else one is appended, which wins
 * in HOCON. Line endings are those of the text (`Documents` hands over `\n` and writes the file's style back).
 */
export function withKnowledgeBasePath(conf: string, relative: string): string {
  const line = `acadus.knowledge-base.path = "${relative.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
  const existing = /^[ \t]*acadus\.knowledge-base\.path[ \t]*[=:].*$/m;
  if (existing.test(conf)) return conf.replace(existing, () => line);
  return `${conf}${conf === '' || conf.endsWith('\n') ? '' : '\n'}${line}\n`;
}

/** The `name` of the `[kb]` table of an `acadus-kb.toml`, or `undefined`. */
export function kbNameFromToml(text: string): string | undefined {
  let inKb = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      inKb = line === '[kb]';
      continue;
    }
    const match = /^name\s*=\s*"(.*)"\s*(#.*)?$/.exec(line);
    if (!match) continue;
    if (inKb) return (match[1] ?? '').trim() === '' ? undefined : match[1];
  }
  return undefined;
}

/** Tool versions and capability probes, kept for the life of the service. */
class ProbeCache {
  readonly tools = new Map<string, Promise<KnowledgeBaseTool>>();
  readonly resolvedTools = new Map<string, KnowledgeBaseTool>();
  readonly flags = new Map<string, Promise<boolean>>();

  flag(key: string, probe: () => Promise<boolean>): Promise<boolean> {
    let pending = this.flags.get(key);
    if (!pending) {
      pending = probe();
      this.flags.set(key, pending);
    }
    return pending;
  }
}

function toolKey(prefix: readonly string[], executable: string): string {
  return [...prefix, executable].join('\u0000');
}

export class KnowledgeBaseServiceImpl implements KnowledgeBaseService {
  private readonly platform: PlatformServices;
  private readonly config: Pick<
    AcadusConfig,
    'knowledgeBasePath' | 'invalidate' | 'projectConfPath'
  >;
  private readonly accounts: KbServerAccounts;
  private readonly session: KbServerSession;
  private readonly registry: KbWebServerRegistry;
  private readonly probes = new ProbeCache();
  /** Key of the web server this workspace holds a lease on. */
  private leasedKey: string | undefined;
  private webServerChain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly workspace: AcadusWorkspace,
    options: KnowledgeBaseServiceOptions = {},
  ) {
    this.platform = workspace.platform;
    this.config = options.config ?? workspace.get(AcadusConfigKey);
    this.accounts =
      options.accounts ??
      new KbServerAccounts(this.platform.secrets, this.platform.state, this.platform.clock);
    this.session =
      options.session ??
      new KbServerSession(options.serverClient ?? new KbServerClient(), this.accounts);
    this.registry = options.webServers ?? sharedKbWebServers();
  }

  // --- Location and status ---------------------------------------------------------------------

  baseDir(): string {
    return this.workspace.root;
  }

  async root(): Promise<string> {
    const external = this.platform.settings.get('acadus.knowledgeBase.externalPath').trim();
    if (external !== '') return path.resolve(external);
    const configured = await this.config.knowledgeBasePath();
    return path.isAbsolute(configured)
      ? path.resolve(configured)
      : path.resolve(this.baseDir(), configured);
  }

  connection(): KbConnection {
    const settings = this.platform.settings;
    return {
      kind: kbConnectionKindOf(settings.get('acadus.knowledgeBase.connection')),
      commandPrefix: parseCommandPrefix(
        settings.get('acadus.knowledgeBase.command'),
        this.platform.env.platform,
      ),
      remoteRoot: settings.get('acadus.knowledgeBase.remoteRoot').trim(),
      serverUrl: KbServers.normalize(settings.get('acadus.knowledgeBase.serverUrl')) ?? '',
      serverSlug: settings.get('acadus.knowledgeBase.serverSlug').trim(),
    };
  }

  serverUrl(): string | undefined {
    return KbServers.normalize(this.platform.settings.get('acadus.knowledgeBase.serverUrl'));
  }

  private isFolder(): boolean {
    return this.connection().kind === 'folder';
  }

  async isPresent(): Promise<boolean> {
    const connection = this.connection();
    if (connection.kind === 'folder')
      return this.isFile(path.join(await this.root(), KB_CONFIG_FILE));
    // Not probed: a process per status call would not be cheap. `probe()` asks the CLI.
    return isConnectionConfigured(connection);
  }

  async status(): Promise<KnowledgeBaseStatus> {
    const connection = this.connection();
    const connected = this.platform.state.get('acadus.kb.agentsConnected');
    if (connection.kind !== 'folder') {
      const present = isConnectionConfigured(connection);
      return {
        root: describeConnection(connection),
        relativePath: undefined,
        present,
        name: connection.kind === 'server' && present ? connection.serverSlug : undefined,
        papers: 0,
        openProposals: 0,
        agentsConnected: present && connected.path !== '',
        agentsNeedReconnect: false,
        connection,
        location: describeConnection(connection),
        upstreams: [],
        external: true,
      };
    }
    const root = await this.root();
    const present = await this.isFile(path.join(root, KB_CONFIG_FILE));
    const agentsSet = present && connected.path !== '';
    let stale = false;
    if (agentsSet) {
      if (connected.path !== this.baseDir()) stale = true;
      else {
        // The cached version only: it exists once something has run `--version` this session.
        const cached = await this.cachedTool();
        if (cached?.version !== undefined && cached.version !== connected.version) stale = true;
      }
    }
    const relativePath = await this.relativeToProject(root);
    return {
      root,
      relativePath,
      present,
      name: present ? await this.kbName(root) : undefined,
      papers: present ? await this.countMarkdown(path.join(root, 'papers')) : 0,
      openProposals: present ? await this.countOpenProposals(root) : 0,
      agentsConnected: agentsSet && !stale,
      agentsNeedReconnect: stale,
      connection,
      location: await this.displayPath(root),
      upstreams: present ? await this.upstreamStates(root) : [],
      external: relativePath === undefined,
    };
  }

  async displayPath(root?: string): Promise<string> {
    const connection = this.connection();
    if (connection.kind !== 'folder') return describeConnection(connection);
    const folder = root ?? (await this.root());
    const relative = await this.relativeToProject(folder);
    return relative !== undefined ? `${relative}/` : folder;
  }

  async requirePresent(): Promise<string> {
    if (!this.isFolder()) throw new KnowledgeBaseError(this.notAFolder());
    const root = await this.root();
    if (!(await this.isFile(path.join(root, KB_CONFIG_FILE)))) {
      throw new KnowledgeBaseError(
        `This project has no knowledge base at ${await this.displayPath(root)}. Set one up first.`,
      );
    }
    return root;
  }

  private notAFolder(): string {
    return this.connection().kind === 'server'
      ? "This project's knowledge base is hosted on a server, so it has no local folder. " +
          'Use the hosted web UI (Open Knowledge Base) or switch the connection to a local folder in Settings.'
      : 'This project reaches its knowledge base through a command, so it has no local folder here.';
  }

  // --- The installed acadus-kb -----------------------------------------------------------------

  async tool(): Promise<KnowledgeBaseTool> {
    const connection = this.connection();
    if (connection.kind === 'command') {
      const prefix = connection.commandPrefix;
      if (prefix.length === 0) return new KnowledgeBaseTool(undefined, undefined);
      return this.probeTool(prefix, KB_REMOTE_EXECUTABLE);
    }
    const executable = await this.resolveExecutable();
    if (executable === undefined) return new KnowledgeBaseTool(undefined, undefined);
    return this.probeTool([], executable);
  }

  private probeTool(prefix: readonly string[], executable: string): Promise<KnowledgeBaseTool> {
    const key = toolKey(prefix, executable);
    let pending = this.probes.tools.get(key);
    if (!pending) {
      pending = kbVersion(this.platform.process, executable, prefix).then((version) => {
        const tool = new KnowledgeBaseTool(executable, version, prefix);
        this.probes.resolvedTools.set(key, tool);
        return tool;
      });
      this.probes.tools.set(key, pending);
    }
    return pending;
  }

  private async resolveExecutable(): Promise<string | undefined> {
    const configured = resolveSettings((k) =>
      this.platform.settings.get(k),
    ).knowledgeBaseExecutable;
    return resolveKbExecutable(this.platform.process, this.platform.env, configured);
  }

  private async cachedTool(): Promise<KnowledgeBaseTool | undefined> {
    const executable = await this.resolveExecutable();
    if (executable === undefined) return undefined;
    return this.probes.resolvedTools.get(toolKey([], executable));
  }

  async needsServerFeatures(): Promise<boolean> {
    switch (this.connection().kind) {
      case 'server':
        return true;
      case 'command':
        return false;
      case 'folder':
        return (await this.upstreams()).length > 0;
    }
  }

  async toolProblem(): Promise<string | undefined> {
    return (await this.tool()).problem(await this.needsServerFeatures());
  }

  async requireTool(serverFeatures?: boolean): Promise<string> {
    const wanted = serverFeatures ?? (await this.needsServerFeatures());
    const tool = await this.tool();
    const problem = tool.problem(wanted);
    if (problem !== undefined) throw new KnowledgeBaseError(problem);
    return tool.executable as string;
  }

  // --- Citation check --------------------------------------------------------------------------

  async localTool(): Promise<KnowledgeBaseTool> {
    const executable = await this.resolveExecutable();
    if (executable === undefined) return new KnowledgeBaseTool(undefined, undefined);
    return this.probeTool([], executable);
  }

  async citeCheckProblem(): Promise<string | undefined> {
    const tool = await this.localTool();
    const executable = tool.executable;
    if (executable === undefined) {
      return `acadus-kb is not installed. Install it with \`${KB_INSTALL_COMMAND}\`, or set its path in the acadus.knowledgeBase.executablePath setting.`;
    }
    if (tool.version === undefined) {
      return `acadus-kb at ${executable} does not run (\`acadus-kb --version\` failed).`;
    }
    const old = `acadus-kb ${tool.version} has no cite-check command; Check Citations needs acadus-kb ${KB_MIN_VERSION_CITE_CHECK} or later. Upgrade with \`uv tool upgrade acadus-kb\`.`;
    if (!isVersionAtLeast(tool.version, KB_MIN_VERSION_CITE_CHECK)) return old;
    // Read from `cite-check --help`, once per executable: a build can carry the version number before it has the command.
    const has = await this.probes.flag(`citeCheck\u0000${toolKey([], executable)}`, () =>
      kbHasCommand(this.platform.process, executable, 'cite-check'),
    );
    return has ? undefined : old;
  }

  async checkCitations(
    bib: string,
    options: { offline?: boolean; only?: readonly string[] } = {},
    operation: Operation = NO_OPERATION,
  ): Promise<CiteCheckReport> {
    const problem = await this.citeCheckProblem();
    if (problem !== undefined) throw new KnowledgeBaseError(problem);
    const executable = (await this.localTool()).executable as string;
    const kbRoot = await this.localKbRoot();
    const args = ['cite-check', bib, '--json'];
    if (options.offline === true) args.push('--offline');
    if (options.only !== undefined && options.only.length > 0) args.push('--only', ...options.only);
    const result = await runKb(this.platform.process, {
      executable,
      kbRoot,
      args,
      cwd: this.baseDir(),
      timeoutMs: KB_CITE_TIMEOUT_MS,
      token: operation.token,
    });
    if (result.cancelled || operation.token.isCancellationRequested) throw new CancelledError();
    const report = parseCiteReport(result.json);
    if (report !== undefined) return report;
    throw new KnowledgeBaseError(`Check Citations failed: ${result.failureMessage()}`);
  }

  // --- Submission check ------------------------------------------------------------------------

  async submitCheckProblem(): Promise<string | undefined> {
    const tool = await this.localTool();
    const executable = tool.executable;
    if (executable === undefined) {
      return `acadus-kb is not installed. Install it with \`${KB_INSTALL_COMMAND}\`, or set its path in the acadus.knowledgeBase.executablePath setting.`;
    }
    if (tool.version === undefined) {
      return `acadus-kb at ${executable} does not run (\`acadus-kb --version\` failed).`;
    }
    // Read from `submit-check --help`, once per executable.
    const has = await this.probes.flag(`submitCheck\u0000${toolKey([], executable)}`, () =>
      kbHasCommand(this.platform.process, executable, 'submit-check'),
    );
    return has
      ? undefined
      : `acadus-kb ${tool.version} has no submit-check command; Check Before Submission needs a newer acadus-kb. Upgrade with \`uv tool upgrade acadus-kb\`.`;
  }

  async submissionVenues(
    tex: string,
    operation: Operation = NO_OPERATION,
  ): Promise<SubmissionVenues> {
    const result = await this.runSubmitCheck(
      ['submit-check', tex, '--venues', '--json'],
      operation,
    );
    const venues = parseSubmissionVenues(result.json);
    if (venues !== undefined) return venues;
    throw new KnowledgeBaseError(`Check Before Submission failed: ${result.failureMessage()}`);
  }

  async submitCheck(
    tex: string,
    options: { venue?: string; offline?: boolean } = {},
    operation: Operation = NO_OPERATION,
  ): Promise<SubmissionReport> {
    const args = ['submit-check', tex, '--json'];
    if (options.venue !== undefined) args.push(`--venue=${options.venue}`);
    if (options.offline === true) args.push('--offline');
    const result = await this.runSubmitCheck(args, operation);
    const report = parseSubmissionReport(result.json);
    if (report !== undefined) return report;
    throw new KnowledgeBaseError(`Check Before Submission failed: ${result.failureMessage()}`);
  }

  private async runSubmitCheck(args: string[], operation: Operation) {
    const problem = await this.submitCheckProblem();
    if (problem !== undefined) throw new KnowledgeBaseError(problem);
    const result = await runKb(this.platform.process, {
      executable: (await this.localTool()).executable as string,
      kbRoot: undefined,
      args,
      cwd: this.baseDir(),
      timeoutMs: KB_CITE_TIMEOUT_MS,
      token: operation.token,
    });
    if (result.cancelled || operation.token.isCancellationRequested) throw new CancelledError();
    return result;
  }

  /** The knowledge base folder to pass as `--kb`: only a local folder connection whose folder holds a knowledge base. */
  private async localKbRoot(): Promise<string | undefined> {
    if (!this.isFolder()) return undefined;
    const root = await this.root();
    return (await this.isFile(path.join(root, KB_CONFIG_FILE))) ? root : undefined;
  }

  // --- Subscriptions ---------------------------------------------------------------------------

  async upstreams(): Promise<KbUpstream[]> {
    if (!this.isFolder()) return [];
    try {
      const toml = path.join(await this.root(), KB_CONFIG_FILE);
      return KbUpstreams.parse(await this.platform.fs.readText(toml));
    } catch {
      return [];
    }
  }

  async subscriptionsOn(server: string): Promise<KbUpstream[]> {
    return (await this.upstreams()).filter((up) =>
      up.url === undefined ? false : KbServers.split(up.url)?.server === server,
    );
  }

  private async upstreamStates(root: string): Promise<KbUpstreamState[]> {
    let ups: KbUpstream[];
    try {
      ups = KbUpstreams.parse(await this.platform.fs.readText(path.join(root, KB_CONFIG_FILE)));
    } catch {
      return [];
    }
    const out: KbUpstreamState[] = [];
    for (const up of ups) {
      let meta: JsonObject | undefined;
      try {
        meta = parseJsonObject(
          await this.platform.fs.readText(
            path.join(root, '.acadus-kb', 'upstreams', `${up.name}.json`),
          ),
        );
      } catch {
        meta = undefined;
      }
      const stale = meta?.['stale'];
      const staleObject = asObject(stale);
      out.push({
        upstream: up,
        pulledAt: stringOrNull(meta?.['pulled_at']),
        stale: staleObject !== undefined || contentOrNull(stale) === 'true',
        staleReason: stringOrNull(staleObject?.['reason']),
        papers: intOrNull(meta?.['papers']),
        concepts: intOrNull(meta?.['concepts']),
      });
    }
    return out;
  }

  async subscribe(
    server: string,
    kbs: readonly KbServerKb[],
    operation: Operation = NO_OPERATION,
  ): Promise<KbUpstream[]> {
    const executable = await this.requireTool(true);
    const root = await this.requirePresent();
    const problem = KbServers.problem(server);
    if (problem !== undefined) throw new KnowledgeBaseError(problem);
    const file = path.join(root, KB_CONFIG_FILE);
    const original = await this.platform.fs.readText(file);
    const existing = KbUpstreams.parse(original);
    const taken = new Set(existing.map((e) => e.name));
    const added: KbUpstream[] = [];
    let text = original;
    for (const kb of kbs) {
      const url = KbServers.kbUrl(server, kb.slug);
      if (existing.some((e) => e.url === url)) continue;
      const up: KbUpstream = {
        name: KbUpstreams.nameFor(kb.slug, taken),
        url,
        tokenEnv: KbServers.tokenEnv(server),
      };
      taken.add(up.name);
      text = KbUpstreams.add(text, up);
      added.push(up);
    }
    if (added.length === 0) return added;
    await this.writeChecked(root, executable, original, text, operation);
    return added;
  }

  async unsubscribe(names: readonly string[], operation: Operation = NO_OPERATION): Promise<void> {
    const executable = await this.requireTool(true);
    const root = await this.requirePresent();
    const file = path.join(root, KB_CONFIG_FILE);
    const original = await this.platform.fs.readText(file);
    const text = names.reduce((acc, name) => KbUpstreams.remove(acc, name), original);
    if (text === original) return;
    await this.writeChecked(root, executable, original, text, operation);
  }

  /** Writes `text` to `acadus-kb.toml` and has acadus-kb read it back; a refusal restores `original`. */
  private async writeChecked(
    root: string,
    executable: string,
    original: string,
    text: string,
    operation: Operation,
  ): Promise<void> {
    const file = path.join(root, KB_CONFIG_FILE);
    await this.platform.fs.writeFileAtomic(file, text);
    let result: AcadusKbResult | undefined;
    let thrown: string | undefined;
    try {
      result = await runKb(this.platform.process, {
        executable,
        kbRoot: root,
        args: ['upstreams'],
        cwd: root,
        timeoutMs: KB_SETUP_TIMEOUT_MS,
        token: operation.token,
      });
    } catch (error) {
      thrown = error instanceof Error ? error.message : String(error);
    }
    if (result?.ok !== true) {
      await this.platform.fs.writeFileAtomic(file, original);
      const why = thrown ?? result?.failureMessage() ?? 'unknown error';
      throw new KnowledgeBaseError(
        `acadus-kb did not accept the change to ${KB_CONFIG_FILE}, so it was undone: ${why}`,
      );
    }
  }

  async tokenEnvironment(upstreams?: readonly KbUpstream[]): Promise<Record<string, string>> {
    const ups = upstreams ?? (await this.upstreams());
    const env: Record<string, string> = {};
    for (const up of ups) {
      if (up.tokenEnv === undefined) continue;
      const server = up.url === undefined ? undefined : KbServers.split(up.url)?.server;
      if (server === undefined) continue;
      if (this.accounts.entry(server) === undefined || !KbServers.mayCarryToken(server)) continue;
      const pat = await this.accounts.resolvePat(server);
      if (pat !== undefined) env[up.tokenEnv] = pat;
    }
    return env;
  }

  // --- Hosted knowledge bases ------------------------------------------------------------------

  defaultHosted(): HostedKb | undefined {
    const connection = this.connection();
    const url = hostedUrlOf(connection);
    if (url === undefined) return undefined;
    return {
      server: connection.serverUrl,
      slug: connection.serverSlug,
      name: connection.serverSlug,
    };
  }

  async hostedKbs(): Promise<HostedKb[]> {
    const out = new Map<string, HostedKb>();
    const own = this.defaultHosted();
    if (own) out.set(hostedKbUrl(own), own);
    for (const up of await this.upstreams()) {
      if (up.url === undefined) continue;
      const parts = KbServers.split(up.url);
      if (!parts) continue;
      const key = up.url.replace(/\/+$/, '');
      if (!out.has(key)) out.set(key, { server: parts.server, slug: parts.slug, name: up.name });
    }
    return [...out.values()];
  }

  async hostedAccess(kb: HostedKb): Promise<string> {
    if (!KbServers.mayCarryToken(kb.server)) {
      throw new KnowledgeBaseError(
        KbServers.problem(kb.server) ?? 'This server address cannot be used.',
      );
    }
    const pat = await this.session.requirePat(kb.server);
    const result = await this.session.verify(kb.server, pat);
    if (result.kind === 'ok') {
      if (!result.value.kbs.some((k) => k.slug === kb.slug)) {
        throw new KnowledgeBaseError(
          `Your token cannot read '${kb.slug}' on ${kb.server}. Ask its maintainers for access, or use a token that is not limited to another knowledge base.`,
        );
      }
      return pat;
    }
    throw new KnowledgeBaseError(serverResultProblem(result) ?? 'The server did not answer.');
  }

  async probe(operation: Operation = NO_OPERATION): Promise<AcadusKbResult> {
    return this.run(['kind', 'show'], KB_PLAN_TIMEOUT_MS, operation);
  }

  // --- Pull and contribute ---------------------------------------------------------------------

  async pull(
    name?: string,
    operation: Operation = NO_OPERATION,
  ): Promise<{ result: AcadusKbResult; pulls: UpstreamPull[] }> {
    const executable = await this.requireTool(true);
    const ups = await this.upstreams();
    const folder = this.isFolder();
    if (folder && ups.length === 0) {
      throw new KnowledgeBaseError(
        'This knowledge base has no subscriptions. Subscribe to shared knowledge bases with the command "Acadus: Update Knowledge Base Subscriptions".',
      );
    }
    const targets = name === undefined ? ups : ups.filter((u) => u.name === name);
    if (folder && targets.length === 0) {
      throw new KnowledgeBaseError(
        `No subscription named '${name}'. Subscribed: ${ups.map((u) => u.name).join(', ')}.`,
      );
    }
    for (const up of targets) {
      const server = up.url === undefined ? undefined : KbServers.split(up.url)?.server;
      if (server === undefined) continue;
      if (up.tokenEnv !== undefined && this.accounts.entry(server) === undefined) {
        throw new KnowledgeBaseError(
          `You are not signed in to ${server}, which '${up.name}' comes from. Sign in with the command "Acadus: Sign In to Knowledge Base Server".`,
        );
      }
    }
    const result = await runKb(
      this.platform.process,
      await this.invocation(
        executable,
        ['pull', ...(name === undefined ? [] : [name])],
        true,
        KB_PULL_TIMEOUT_MS,
        operation,
      ),
    );
    const pulls = parsePulls(result);
    await this.recordPullOutcome(ups, pulls);
    return { result, pulls };
  }

  /** A 401 in a pull flags the server whose upstream it was; a pull that went through clears the flag. */
  private async recordPullOutcome(
    ups: readonly KbUpstream[],
    pulls: readonly UpstreamPull[],
  ): Promise<void> {
    for (const pull of pulls) {
      const url = ups.find((u) => u.name === pull.name)?.url;
      const server = url === undefined ? undefined : KbServers.split(url)?.server;
      if (server === undefined) continue;
      if (pull.status === 'stale' && pull.reason?.includes('answered 401') === true) {
        await this.accounts.markRejected(server);
      } else if (pull.status !== 'stale' && pull.status !== 'failed' && pull.status !== 'offline') {
        await this.accounts.clearRejected(server);
      }
    }
  }

  contributeSupported(): Promise<boolean> {
    return this.supports('contribute', (exe, prefix) =>
      kbHasCommand(this.platform.process, exe, 'contribute', prefix),
    );
  }

  async contributeUnsupportedMessage(): Promise<string> {
    const version = (await this.tool()).version;
    return (
      `The installed acadus-kb${version !== undefined ? ` ${version}` : ''} does not have the \`contribute\` command yet, so nothing was sent. ` +
      'Upgrade with `uv tool upgrade acadus-kb` once a release that has it is out.'
    );
  }

  async contribute(
    kind: string,
    id: string,
    upstream: string,
    teamNotes: boolean,
    operation: Operation = NO_OPERATION,
  ): Promise<AcadusKbResult> {
    const executable = await this.requireTool(true);
    if (!(await this.contributeSupported())) {
      throw new KnowledgeBaseError(await this.contributeUnsupportedMessage());
    }
    if (kind !== 'paper' && kind !== 'concept') {
      throw new KnowledgeBaseError(`Contribute a 'paper' or a 'concept', not '${kind}'.`);
    }
    if (id.trim() === '') throw new KnowledgeBaseError(`Pass the id of the ${kind} to contribute.`);
    const ups = await this.upstreams();
    if (this.isFolder() && !ups.some((u) => u.name === upstream)) {
      const names = ups.map((u) => u.name).join(', ');
      throw new KnowledgeBaseError(
        `This knowledge base does not subscribe to '${upstream}'. Subscribed: ${names === '' ? 'none' : names}.`,
      );
    }
    const args = ['contribute', kind, id, '--to', upstream];
    if (teamNotes && kind === 'paper') args.push('--team-notes');
    const result = await runKb(
      this.platform.process,
      await this.invocation(executable, args, true, KB_PLAN_TIMEOUT_MS, operation),
    );
    const url = ups.find((u) => u.name === upstream)?.url;
    const server = url === undefined ? undefined : KbServers.split(url)?.server;
    if (server !== undefined && result.failureMessage().includes('401')) {
      await this.accounts.markRejected(server);
    }
    return result;
  }

  // --- Ideation results ------------------------------------------------------------------------

  canRecordResults(): boolean {
    return this.isFolder();
  }

  async recordResultProblem(): Promise<string | undefined> {
    if (!this.isFolder()) {
      return (
        `This project's knowledge base is reached by a ${this.connection().kind} connection, and recording a result reads the run export from this machine, ` +
        'so it needs a local folder. Run `acadus-kb ideation result add --run <export>` where the knowledge base lives, or switch to a local folder in Settings.'
      );
    }
    const tool = await this.tool();
    return tool.problem(false) ?? (await this.ideationMissing(tool));
  }

  async recordResult(
    exportFile: string,
    outcome: string,
    statement: string,
    tests: string | undefined,
    operation: Operation = NO_OPERATION,
  ): Promise<AcadusKbResult> {
    this.requireFolderConnection('record a result');
    const problem = await this.recordResultProblem();
    if (problem !== undefined) throw new KnowledgeBaseError(problem);
    // `--flag=value` for every value, so one that starts with `-` (a statement such as "-0.3 on the
    // error") is never read as a flag.
    const args = [
      'ideation',
      'result',
      'add',
      `--run=${exportFile}`,
      `--outcome=${outcome}`,
      `--statement=${statement}`,
    ];
    if (tests !== undefined && tests.trim() !== '') args.push(`--tests=${tests.trim()}`);
    return this.asSomeone(args, operation);
  }

  async recordResultWithArgs(
    addArgs: readonly string[],
    operation: Operation = NO_OPERATION,
  ): Promise<AcadusKbResult> {
    this.requireFolderConnection('record a result');
    const problem = await this.recordResultProblem();
    if (problem !== undefined) throw new KnowledgeBaseError(problem);
    return this.asSomeone(['ideation', 'result', 'add', ...addArgs], operation);
  }

  // --- Ideas: planning, feedback, trajectories, sessions --------------------------------------

  private async ideationMissing(tool: KnowledgeBaseTool): Promise<string | undefined> {
    if (await this.ideationSupported(tool)) return undefined;
    return (
      `The installed acadus-kb${tool.version !== undefined ? ` ${tool.version}` : ''} has no \`ideation\` command. Upgrade it with \`uv tool upgrade acadus-kb\`, ` +
      'then run `acadus-kb extensions enable ideation` in the knowledge base.'
    );
  }

  private ideationSupported(tool: KnowledgeBaseTool): Promise<boolean> {
    const executable = tool.executable;
    if (executable === undefined) return Promise.resolve(false);
    return this.probes.flag(`ideation\u0000${toolKey(tool.prefix, executable)}`, () =>
      kbHasCommand(this.platform.process, executable, 'ideation', tool.prefix),
    );
  }

  async ideationProblem(): Promise<string | undefined> {
    if (this.connection().kind === 'server') {
      return (
        "This project's knowledge base is reached by a server connection, which the plugin cannot read an idea from. " +
        'Connect a local folder or a command in Settings.'
      );
    }
    const tool = await this.tool();
    return tool.problem(false) ?? (await this.ideationMissing(tool));
  }

  private async requireIdeation(): Promise<void> {
    const problem = await this.ideationProblem();
    if (problem !== undefined) throw new KnowledgeBaseError(problem);
  }

  async ideas(limit = 100, operation: Operation = NO_OPERATION): Promise<KbIdeaRow[]> {
    await this.requireIdeation();
    const result = await this.run(
      ['ideation', 'list', '--layer=local', `--limit=${limit}`],
      KB_PLAN_TIMEOUT_MS,
      operation,
    );
    if (!result.ok)
      throw new KnowledgeBaseError(`Listing ideas failed: ${result.failureMessage()}`);
    return objectsOf(result.json?.['ideas']).map((o) => {
      const s = (k: string): string => contentOrNull(o[k]) ?? '';
      return {
        id: s('id').trim() === '' ? s('idea_id') : s('id'),
        title: s('title'),
        type: s('type'),
        status: s('status'),
        version: intOrNull(o['version']) ?? 1,
      };
    });
  }

  /**
   * Runs a command that records who acted. acadus-kb takes the name from `--user`, then `ACADUS_USER`, then the
   * knowledge base repository's `user.email`. When it finds none ("who is acting?"), the project's own git
   * `user.email` is passed as `--user` and the command repeated; with no such email the refusal is returned as it is.
   */
  private async asSomeone(
    args: readonly string[],
    operation: Operation,
    timeoutMs: number = KB_PLAN_TIMEOUT_MS,
  ): Promise<AcadusKbResult> {
    let result = await this.run(args, timeoutMs, operation);
    if (!result.ok && result.failureMessage().includes('who is acting')) {
      const email = await this.gitEmail();
      if (email !== '') result = await this.run([...args, `--user=${email}`], timeoutMs, operation);
    }
    return result;
  }

  private async gitEmail(): Promise<string> {
    try {
      const out = await this.platform.process.run({
        argv: ['git', 'config', 'user.email'],
        cwd: this.baseDir(),
        timeoutMs: 20_000,
      });
      return out.exitCode === 0 ? out.stdout.trim() : '';
    } catch {
      return '';
    }
  }

  mcpReadOnlySupported(): Promise<boolean> {
    return this.supports('mcpReadOnly', (exe, prefix) =>
      kbHelpMentions(this.platform.process, exe, ['serve'], '--read-only', prefix),
    );
  }

  async ideaTrajectory(id: string, operation: Operation = NO_OPERATION): Promise<JsonObject> {
    await this.requireIdeation();
    const clean = id.trim();
    if (clean === '') throw new KnowledgeBaseError(NAME_THE_IDEA);
    const result = await this.run(['ideation', 'trajectory', clean], KB_PLAN_TIMEOUT_MS, operation);
    const body = result.json;
    if (!result.ok || body === undefined) {
      throw new KnowledgeBaseError(
        `The trajectory of ${clean} could not be read: ${result.failureMessage()}`,
      );
    }
    return body;
  }

  async resultDetails(
    resultId: string,
    operation: Operation = NO_OPERATION,
  ): Promise<JsonObject | undefined> {
    if ((await this.ideationProblem()) !== undefined) return undefined;
    const result = await this.run(
      ['ideation', 'result', 'show', resultId.trim()],
      KB_PLAN_TIMEOUT_MS,
      operation,
    );
    return result.ok ? result.json : undefined;
  }

  sessionSeedSupported(): Promise<boolean> {
    return this.supports('seed', (exe, prefix) =>
      kbHelpMentions(this.platform.process, exe, ['ideation', 'session', 'new'], '--seed', prefix),
    );
  }

  async startSession(
    title: string,
    seed?: string,
    operation: Operation = NO_OPERATION,
  ): Promise<StartedSession> {
    await this.requireIdeation();
    const useSeed = seed !== undefined && seed.trim() !== '' && (await this.sessionSeedSupported());
    const args = ['ideation', 'session', 'new', `--title=${title.trim()}`];
    if (useSeed) args.push(`--seed=${(seed ?? '').trim()}`);
    const result = await this.asSomeone(args, operation);
    const id = result.string('session');
    if (!result.ok || id === undefined) {
      throw new KnowledgeBaseError(`The session could not be started: ${result.failureMessage()}`);
    }
    return { id, seeded: useSeed, raw: result };
  }

  async sayEstimateUsd(
    session: string,
    text: string,
    operation: Operation = NO_OPERATION,
  ): Promise<number | undefined> {
    await this.requireIdeation();
    const result = await this.asSomeone(['ideation', 'say', '--plan', session, text], operation);
    return doubleOrNull(asObject(result.json?.['estimate'])?.['total_usd']);
  }

  async say(
    session: string,
    text: string,
    operation: Operation = NO_OPERATION,
  ): Promise<AcadusKbResult> {
    await this.requireIdeation();
    return this.asSomeone(['ideation', 'say', session, text], operation, KB_PULL_TIMEOUT_MS);
  }

  // --- Setup -----------------------------------------------------------------------------------

  async create(operation: Operation = NO_OPERATION): Promise<string> {
    this.requireFolderConnection('create a knowledge base');
    const executable = await this.requireTool();
    await this.clearExternalPath();
    const root = await this.root();
    if (await this.isFile(path.join(root, KB_CONFIG_FILE))) {
      throw new KnowledgeBaseError(
        `A knowledge base already exists at ${await this.displayPath(root)}.`,
      );
    }
    const args = ['init', root, '--name', this.workspace.name];
    if (await this.insideGitRepository(this.baseDir())) args.push('--no-git');
    const result = await runKb(this.platform.process, {
      executable,
      args,
      timeoutMs: KB_SETUP_TIMEOUT_MS,
      token: operation.token,
    });
    if (!result.ok)
      throw new KnowledgeBaseError(`acadus-kb init failed: ${result.failureMessage()}`);
    this.afterSetup();
    return root;
  }

  async link(folder: string): Promise<void> {
    this.requireFolderConnection('link a folder');
    const root = path.resolve(folder);
    if (!(await this.isFile(path.join(root, KB_CONFIG_FILE)))) {
      throw new KnowledgeBaseError(
        `${root} has no ${KB_CONFIG_FILE}, so it is not an acadus-kb knowledge base.`,
      );
    }
    const relative = await this.relativeToProject(root);
    if (relative !== undefined) {
      await this.clearExternalPath();
      await this.writeProjectPath(relative);
    } else {
      await this.platform.settings.update('acadus.knowledgeBase.externalPath', root, 'workspace');
    }
    this.afterSetup();
  }

  async connectAgents(operation: Operation = NO_OPERATION): Promise<string[]> {
    const connection = this.connection();
    if (connection.kind === 'server') return this.connectHostedAgents(operation);
    if (connection.kind === 'command') {
      throw new KnowledgeBaseError(
        'Agents cannot be connected from the IDE to a knowledge base reached through a command. In a terminal, run ' +
          '`acadus-kb agent install claude --docker <container>` for a container, or register `serve mcp` with Claude Code by hand.',
      );
    }
    const executable = await this.requireTool();
    const root = await this.requirePresent();
    const result = await runKb(this.platform.process, {
      executable,
      kbRoot: root,
      args: ['agent', 'install', 'claude', '--scope', 'local', '--name', KB_SERVER_NAME],
      cwd: this.baseDir(),
      timeoutMs: KB_SETUP_TIMEOUT_MS,
      token: operation.token,
    });
    const steps = Array.isArray(result.json?.['steps'])
      ? (result.json?.['steps'] as unknown[]).map((s) => contentOrNull(s) ?? JSON.stringify(s))
      : [];
    if (result.exitCode !== 0 && result.status !== 'partial') {
      throw new KnowledgeBaseError(`acadus-kb agent install failed: ${result.failureMessage()}`);
    }
    await this.appendClaudeMdSection(root);
    if (result.status === 'success') {
      await this.platform.state.update('acadus.kb.agentsConnected', {
        path: this.baseDir(),
        version: (await this.tool()).version ?? '',
      });
    }
    return result.status === 'success'
      ? steps
      : [
          ...steps,
          'Claude Code was not reachable, so the server was not registered; run the command above, or Connect Agents again once `claude` is on PATH.',
        ];
  }

  /**
   * Registers the hosted knowledge base's MCP endpoint (`<server>/kb/<slug>/mcp`) with Claude Code at local
   * scope. The Authorization header holds the variable's name, `${ENV}`, in place of the token: Claude Code
   * expands it from its own environment when it connects, so the token is in no config file and on no command
   * line. The user exports the variable where Claude Code starts.
   */
  private async connectHostedAgents(operation: Operation): Promise<string[]> {
    const connection = this.connection();
    const url = hostedUrlOf(connection);
    if (url === undefined) {
      throw new KnowledgeBaseError(
        "Set the server address and the knowledge base's slug in Settings first.",
      );
    }
    const problem = KbServers.problem(connection.serverUrl);
    if (problem !== undefined) throw new KnowledgeBaseError(problem);
    const env = KbServers.tokenEnv(connection.serverUrl);
    const claude = resolveSettings((k) => this.platform.settings.get(k)).claudeCliExecutable;
    const manual = `claude mcp add --scope local --transport http ${KB_SERVER_NAME} ${url}/mcp --header 'Authorization: Bearer $${env}'`;
    const run = (args: readonly string[], timeoutMs: number) =>
      this.platform.process.run({
        argv: [claude, ...args],
        cwd: this.baseDir(),
        timeoutMs,
        token: operation.token,
      });
    // A server of that name from an earlier connection is replaced; a failure here only means there was none.
    await run(['mcp', 'remove', '--scope', 'local', KB_SERVER_NAME], 30_000);
    const added = await run(
      [
        'mcp',
        'add',
        '--scope',
        'local',
        '--transport',
        'http',
        KB_SERVER_NAME,
        `${url}/mcp`,
        '--header',
        `Authorization: Bearer \${${env}}`,
      ],
      60_000,
    );
    if (added.exitCode !== 0 || added.startError !== undefined || added.timedOut) {
      throw new KnowledgeBaseError(
        `Claude Code was not reachable, so the server was not registered. Once \`claude\` is on PATH, run: ${manual}`,
      );
    }
    await this.platform.state.update('acadus.kb.agentsConnected', {
      path: this.baseDir(),
      version: '',
    });
    return [
      `claude mcp add --scope local --transport http ${KB_SERVER_NAME} ${url}/mcp (the header names \${${env}}, not the token)`,
      `Set ${env} to your access token in the environment Claude Code starts in; Claude Code reads it when it connects.`,
    ];
  }

  private requireFolderConnection(what: string): void {
    if (!this.isFolder()) {
      throw new KnowledgeBaseError(
        `Cannot ${what}: this project's knowledge base is reached by a ${this.connection().kind} connection. Switch to a local folder in Settings first.`,
      );
    }
  }

  private afterSetup(): void {
    this.config.invalidate();
    this.platform.events.emit('knowledgeBaseChanged');
  }

  // --- Sync and add ----------------------------------------------------------------------------

  async planSync(operation: Operation = NO_OPERATION): Promise<KnowledgeBasePlan> {
    return toPlan(await this.run(['sync', '--plan'], KB_PLAN_TIMEOUT_MS, operation));
  }

  sync(budgetUsd?: number, operation: Operation = NO_OPERATION): Promise<AcadusKbResult> {
    return this.run(
      ['sync', '--budget-usd', javaDoubleToString(budgetUsd ?? this.budget())],
      KB_LONG_TIMEOUT_MS,
      operation,
    );
  }

  async planAdd(
    items: readonly string[],
    operation: Operation = NO_OPERATION,
  ): Promise<KnowledgeBasePlan> {
    await this.requireReadableByCli(items);
    return toPlan(
      await this.run(
        ['add', '--plan', '--on-duplicate', 'skip', ...items],
        KB_PLAN_TIMEOUT_MS,
        operation,
      ),
    );
  }

  async add(
    items: readonly string[],
    budgetUsd?: number,
    operation: Operation = NO_OPERATION,
  ): Promise<AcadusKbResult> {
    await this.requireReadableByCli(items);
    return this.run(
      [
        'add',
        '--on-duplicate',
        'skip',
        '--budget-usd',
        javaDoubleToString(budgetUsd ?? this.budget()),
        ...items,
      ],
      KB_LONG_TIMEOUT_MS,
      operation,
    );
  }

  budget(): number {
    return resolveSettings((k) => this.platform.settings.get(k)).knowledgeBaseBudgetUsd;
  }

  /** A command connection runs acadus-kb elsewhere, where this machine's files do not exist. */
  private async requireReadableByCli(items: readonly string[]): Promise<void> {
    if (this.connection().kind !== 'command') return;
    for (const item of items) {
      const file = path.isAbsolute(item) ? item : this.workspace.resolve(item);
      if ((await this.platform.fs.stat(file)) !== undefined) {
        throw new KnowledgeBaseError(
          'A knowledge base reached through a command cannot read files from this machine. Add DOIs, arXiv ids, or URLs, ' +
            'or copy the files into the container or host first.',
        );
      }
    }
  }

  // --- Running the CLI -------------------------------------------------------------------------

  runCommand(
    args: readonly string[],
    operation: Operation = NO_OPERATION,
    timeoutMs: number = KB_PLAN_TIMEOUT_MS,
  ): Promise<AcadusKbResult> {
    return this.run(args, timeoutMs, operation);
  }

  resolvedExecutable(): Promise<string | undefined> {
    return this.resolveExecutable();
  }

  private async run(
    args: readonly string[],
    timeoutMs: number,
    operation: Operation,
  ): Promise<AcadusKbResult> {
    const executable = await this.requireTool();
    return runKb(
      this.platform.process,
      await this.invocation(executable, args, false, timeoutMs, operation),
    );
  }

  /**
   * One CLI call on this project's knowledge base: through the command prefix for a command connection,
   * with the upstreams' tokens in the child's environment when `withTokens` is set (folder connections only,
   * since a prefix may not pass an environment on).
   */
  private async invocation(
    executable: string,
    args: readonly string[],
    withTokens: boolean,
    timeoutMs: number,
    operation: Operation,
  ): Promise<RunKbOptions> {
    const connection = this.connection();
    switch (connection.kind) {
      case 'folder': {
        const root = await this.requirePresent();
        const env = withTokens ? await this.tokenEnvironment() : undefined;
        return {
          executable,
          kbRoot: root,
          args,
          cwd: root,
          env,
          timeoutMs,
          token: operation.token,
        };
      }
      case 'command':
        if (connection.commandPrefix.length === 0) {
          throw new KnowledgeBaseError('Set the command that reaches acadus-kb in Settings first.');
        }
        return {
          executable,
          kbRoot: connection.remoteRoot === '' ? undefined : connection.remoteRoot,
          args,
          prefix: connection.commandPrefix,
          timeoutMs,
          token: operation.token,
        };
      case 'server':
        throw new KnowledgeBaseError(this.notAFolder());
    }
  }

  private async supports(
    name: string,
    probe: (executable: string, prefix: readonly string[]) => Promise<boolean>,
  ): Promise<boolean> {
    const tool = await this.tool();
    const executable = tool.executable;
    if (executable === undefined) return false;
    return this.probes.flag(`${name}\u0000${toolKey(tool.prefix, executable)}`, () =>
      probe(executable, tool.prefix),
    );
  }

  // --- Web server ------------------------------------------------------------------------------

  webServer(operation: Operation = NO_OPERATION): Promise<KbWebServer> {
    if (this.connection().kind === 'command') {
      return Promise.reject(
        new KnowledgeBaseError(
          'A knowledge base reached through a command has no web UI in the IDE: its server would run inside the container or on the remote host. ' +
            'Open the web UI it publishes in a browser, or switch to a local folder in Settings.',
        ),
      );
    }
    return this.serialized(async () => {
      const executable = await this.requireTool();
      const root = await this.requirePresent();
      const environment = await this.tokenEnvironment();
      const key = await webServerKey(this.platform.fs, root);
      const held = this.leasedKey;
      // The workspace was pointed at another knowledge base since it took its lease.
      if (held !== undefined && held !== key) {
        await this.registry.release(held);
        this.leasedKey = undefined;
      }
      const server = await this.registry.acquire({
        root,
        executable,
        process: this.platform.process,
        clock: this.platform.clock,
        fs: this.platform.fs,
        alreadyLeased: this.leasedKey !== undefined,
        operation,
        environment,
        log: this.platform.log,
      });
      this.leasedKey = key;
      return server;
    });
  }

  async releaseWebServer(): Promise<void> {
    await this.serialized(async () => {
      const held = this.leasedKey;
      this.leasedKey = undefined;
      if (held !== undefined) await this.registry.release(held);
    });
  }

  private serialized<T>(work: () => Promise<T>): Promise<T> {
    const run = this.webServerChain.then(work, work);
    this.webServerChain = run.catch(() => undefined);
    return run;
  }

  dispose(): void {
    void this.releaseWebServer();
  }

  // --- Helpers ---------------------------------------------------------------------------------

  private async isFile(file: string): Promise<boolean> {
    return (await this.platform.fs.stat(file))?.type === 'file';
  }

  /** The path with symbolic links resolved, as far as it exists. */
  private async canonical(file: string): Promise<string> {
    try {
      return await this.platform.fs.realpath(file);
    } catch {
      const parent = path.dirname(file);
      if (parent === file) return file;
      return path.join(await this.canonical(parent), path.basename(file));
    }
  }

  private async relativeToProject(root: string): Promise<string | undefined> {
    const base = await this.canonical(this.baseDir());
    const target = await this.canonical(root);
    const relative = path.relative(base, target);
    if (path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`)) {
      return undefined;
    }
    return relative.split(path.sep).join('/') || '.';
  }

  private async kbName(root: string): Promise<string | undefined> {
    try {
      return kbNameFromToml(await this.platform.fs.readText(path.join(root, KB_CONFIG_FILE)));
    } catch {
      return undefined;
    }
  }

  private async countMarkdown(dir: string): Promise<number> {
    let count = 0;
    let entries;
    try {
      entries = await this.platform.fs.readDir(dir);
    } catch {
      return 0;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.type === 'directory') count += await this.countMarkdown(full);
      else if (entry.type === 'file' && entry.name.endsWith('.md')) count++;
      else if (entry.type === 'symlink') {
        const stat = await this.platform.fs.stat(full);
        if (stat?.type === 'file' && entry.name.endsWith('.md')) count++;
      }
    }
    return count;
  }

  private async countOpenProposals(root: string): Promise<number> {
    try {
      const entries = await this.platform.fs.readDir(path.join(root, 'proposals', 'open'));
      let count = 0;
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        if (entry.type === 'file') count++;
        else if (entry.type === 'symlink') {
          if (
            (await this.platform.fs.stat(path.join(root, 'proposals', 'open', entry.name)))
              ?.type === 'file'
          )
            count++;
        }
      }
      return count;
    } catch {
      return 0;
    }
  }

  private async insideGitRepository(dir: string): Promise<boolean> {
    let current = path.resolve(dir);
    for (;;) {
      if ((await this.platform.fs.stat(path.join(current, '.git'))) !== undefined) return true;
      const parent = path.dirname(current);
      if (parent === current) return false;
      current = parent;
    }
  }

  /** Forgets an external path the user linked earlier, whichever settings layer holds it. */
  private async clearExternalPath(): Promise<void> {
    const settings = this.platform.settings;
    const key = 'acadus.knowledgeBase.externalPath';
    if (settings.get(key).trim() === '') return;
    if (settings.inspect(key).workspace !== undefined)
      await settings.update(key, undefined, 'workspace');
    // A user-level value stays visible after that: an empty workspace value overrides it.
    if (settings.get(key).trim() !== '') await settings.update(key, '', 'workspace');
  }

  /** Sets `acadus.knowledge-base.path` in the committed `.acadus/acadus.conf`; a later key wins in HOCON. */
  private async writeProjectPath(relative: string): Promise<void> {
    if (relative === (await this.config.knowledgeBasePath())) return;
    const conf = this.config.projectConfPath();
    await this.platform.fs.mkdir(path.dirname(conf));
    let current = '';
    try {
      current = await this.platform.documents.readText(conf);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    await this.platform.documents.replaceText(conf, withKnowledgeBasePath(current, relative), {
      label: 'Set the knowledge base path',
    });
    this.config.invalidate();
  }

  private async appendClaudeMdSection(root: string): Promise<void> {
    const claudeMd = path.join(this.baseDir(), 'CLAUDE.md');
    let text = '';
    try {
      text = await this.platform.documents.readText(claudeMd);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if (text.includes(CLAUDE_MD_HEADING)) return;
    const relative = await this.relativeToProject(root);
    const where =
      relative !== undefined ? `in \`${relative}/\`` : 'linked from outside this repository';
    const section = claudeMdSection(where);
    await this.platform.documents.replaceText(
      claudeMd,
      text === '' ? section : `${text.trimEnd()}\n\n${section}`,
      { label: 'Add the knowledge base section' },
    );
  }
}

const NAME_THE_IDEA = 'Name the idea (an id like idea-trust-calibration-probe-k3x9q2).';

/** The upstream entries of a `pull` result. */
export function parsePulls(result: AcadusKbResult): UpstreamPull[] {
  return objectsOf(result.json?.['upstreams']).map((o) => ({
    name: stringOrNull(o['name']) ?? '',
    status: stringOrNull(o['status']) ?? '',
    reason: stringOrNull(o['reason']),
    papers: intOrNull(o['papers']),
    concepts: intOrNull(o['concepts']),
  }));
}

function toPlan(result: AcadusKbResult): KnowledgeBasePlan {
  if (!result.ok) {
    throw new KnowledgeBaseError(`acadus-kb could not plan the run: ${result.failureMessage()}`);
  }
  const plan = asObject(result.json?.['plan']);
  return {
    papers: intOrNull(plan?.['intake']) ?? 0,
    cards: intOrNull(plan?.['cards_planned']) ?? 0,
    estimatedCostUsd: doubleOrNull(plan?.['estimated_cost_usd']) ?? 0,
    raw: plan,
  };
}
