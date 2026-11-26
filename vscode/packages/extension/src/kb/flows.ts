import {
  type AcadusWorkspace,
  AcadusProjectDetector,
  type HostedKb,
  hostedKbUrl,
  KB_INSTALL_COMMAND,
  KnowledgeBaseServiceKey,
  type Operation,
} from '@acadus/core';
import { background, describeError, TitledNotifier } from './background';
import { kbSettingsProblems } from './validate';
import {
  commandConnectionText,
  hostedLabel,
  isEmptyPlan,
  isKnowledgeBaseFile,
  KB_TITLE,
  NO_SUBSCRIPTIONS_TEXT,
  OPEN_ACTION_LABEL,
  planDetails,
  pullSummary,
  SET_UP_INTRO,
} from './texts';

/** What the knowledge base flows need from the editor besides the prompts of the workspace. */
export interface KbFlowEnvironment {
  readonly workspace: AcadusWorkspace;
  /** Show the knowledge base tab at a route (`paper/<id>`, empty for Today). `hosted` opens a subscribed knowledge base. */
  openTab(route?: string, hosted?: HostedKb): unknown;
  /** Put text on the clipboard. */
  copyToClipboard(text: string): PromiseLike<void> | void;
  /** Run a command of the extension by id. */
  runCommand(id: string, ...args: unknown[]): PromiseLike<unknown>;
  /** Keep the derived `.acadus-kb/` folder out of the workspace's search and file watching (parity item KB-08). */
  hideDerivedFolder(): PromiseLike<void> | void;
  /** Ask for a folder (the open-folder dialog). `undefined` when the person cancels. */
  chooseFolder(title: string): PromiseLike<string | undefined>;
}

function parts(env: KbFlowEnvironment) {
  const { workspace } = env;
  return {
    kb: workspace.get(KnowledgeBaseServiceKey),
    prompts: workspace.platform.prompts,
    notifier: new TitledNotifier(workspace.platform.prompts, KB_TITLE),
  };
}

function openAction(env: KbFlowEnvironment) {
  return { id: 'open', label: OPEN_ACTION_LABEL, run: () => env.openTab() };
}

/**
 * Before any acadus-kb command: checks that acadus-kb is installed and recent enough (parity item KB-26). A tool
 * that is missing gets a dialog with a button that copies the install command; any other problem is a warning.
 */
export async function checkTool(env: KbFlowEnvironment): Promise<boolean> {
  const { kb, prompts, notifier } = parts(env);
  // A connection that is not filled in is said so, and not reported as a missing acadus-kb (parity item KB-37).
  const [settingsProblem] = kbSettingsProblems(env.workspace.platform.settings);
  if (settingsProblem !== undefined) {
    void notifier.notify(settingsProblem, 'warning');
    return false;
  }
  const checked = await background(
    prompts,
    'Checking acadus-kb',
    async () => {
      const tool = await kb.tool();
      return { tool, problem: tool.problem(await kb.needsServerFeatures()) };
    },
    { cancellable: false },
  );
  if (checked.kind === 'failed') {
    void notifier.notify(checked.message, 'error');
    return false;
  }
  if (checked.kind === 'cancelled') return false;
  const { tool, problem } = checked.value;
  if (problem === undefined) return true;
  if (tool.executable === undefined) {
    const copy = await prompts.confirm({
      title: KB_TITLE,
      message: problem,
      confirmLabel: 'Copy Install Command',
      cancelLabel: 'Close',
    });
    if (copy) {
      await env.copyToClipboard(KB_INSTALL_COMMAND);
      void notifier.notify('The install command is on the clipboard.');
    }
  } else {
    void notifier.notify(problem, 'warning');
  }
  return false;
}

/** Open Knowledge Base (parity item KB-27). */
export async function openKnowledgeBase(env: KbFlowEnvironment): Promise<void> {
  const { kb, prompts } = parts(env);
  if (!(await kb.isPresent())) return setUpKnowledgeBase(env);
  const connection = kb.connection();
  if (connection.kind === 'server') {
    // A hosted knowledge base is the server's own page. No acadus-kb install is involved.
    await env.openTab();
    return;
  }
  if (connection.kind === 'command') {
    const description = (await kb.status()).location;
    await prompts.notify({ level: 'info', message: commandConnectionText(description) });
    return;
  }
  if (await checkTool(env)) await env.openTab();
}

/** Set Up Literature Knowledge Base (parity item KB-25): create one in the project or link an existing folder. */
export async function setUpKnowledgeBase(env: KbFlowEnvironment): Promise<void> {
  const { kb, prompts, notifier } = parts(env);
  if (await kb.isPresent()) {
    await env.openTab();
    return;
  }
  const { workspace } = env;
  if (!(await AcadusProjectDetector.isEnabled(workspace.platform.fs, workspace.root))) {
    const initialize = await prompts.confirm({
      title: KB_TITLE,
      message: 'A knowledge base belongs to an Acadus project. Initialize this project first.',
      confirmLabel: 'Initialize…',
    });
    if (initialize) await env.runCommand('acadus.initializeProject');
    return;
  }
  if (!(await checkTool(env))) return;
  const target = await kb.displayPath();
  const choice = await prompts.pick(
    [
      {
        value: 'create' as const,
        label: `Create in ${target}`,
        detail: 'Start a new knowledge base inside this project.',
      },
      {
        value: 'link' as const,
        label: 'Link Existing…',
        detail: 'Use a knowledge base folder you already have (it holds acadus-kb.toml).',
      },
    ],
    {
      title: `${KB_TITLE}: ${SET_UP_INTRO}`,
      placeholder: 'Create a new knowledge base or link one',
    },
  );
  if (choice === undefined) return;

  let done: string;
  if (choice === 'create') {
    const created = await background(prompts, 'Creating the knowledge base', async (operation) => {
      await kb.create(operation);
      return await connectAgents(env, operation);
    });
    if (created.kind === 'failed') return void notifier.notify(created.message, 'error');
    if (created.kind === 'cancelled') return;
    done = `Created a knowledge base in ${await kb.displayPath()}.`;
    await hideDerived(env);
    return reportSetup(env, done, created.value);
  }
  const folder = await env.chooseFolder('Choose the Knowledge Base Folder (with acadus-kb.toml)');
  if (folder === undefined) return;
  const linked = await background(prompts, 'Linking the knowledge base', async (operation) => {
    await kb.link(folder);
    return await connectAgents(env, operation);
  });
  if (linked.kind === 'failed') return void notifier.notify(linked.message, 'error');
  if (linked.kind === 'cancelled') return;
  done = `Linked the knowledge base at ${await kb.displayPath()}.`;
  await hideDerived(env);
  reportSetup(env, done, linked.value);
}

/** A failure to write the settings must not undo the setup. */
async function hideDerived(env: KbFlowEnvironment): Promise<void> {
  try {
    await env.hideDerivedFolder();
  } catch (error) {
    env.workspace.platform.log.warn(
      `Could not exclude .acadus-kb/ from search: ${describeError(error)}`,
    );
  }
}

type ConnectOutcome = { ok: true } | { ok: false; message: string };

/** Connecting agents can fail on its own (no `claude` on the path) without undoing the setup. */
async function connectAgents(
  env: KbFlowEnvironment,
  operation: Operation,
): Promise<ConnectOutcome> {
  try {
    await parts(env).kb.connectAgents(operation);
    return { ok: true };
  } catch (error) {
    return { ok: false, message: describeError(error) };
  }
}

function reportSetup(env: KbFlowEnvironment, done: string, agents: ConnectOutcome): void {
  const { notifier } = parts(env);
  if (agents.ok) {
    void notifier.notify(
      `${done} Claude Code in this project now has the acadus-kb skill and MCP server.`,
      'info',
      [openAction(env)],
    );
  } else {
    void notifier.notify(
      `${done} Connecting agents failed: ${agents.message}. Use Connect Agents to Knowledge Base to retry.`,
      'warning',
      [openAction(env)],
    );
  }
}

/** Open Subscribed Knowledge Base (parity item KB-28). */
export async function openHostedKnowledgeBase(env: KbFlowEnvironment): Promise<void> {
  const { kb, prompts, notifier } = parts(env);
  const choices = await kb.hostedKbs();
  if (choices.length === 0) {
    void notifier.notify(NO_SUBSCRIPTIONS_TEXT, 'warning');
    return;
  }
  const only = choices.length === 1 ? choices[0] : undefined;
  const chosen =
    only ??
    (await prompts.pick(
      choices.map((kbRow) => ({
        value: kbRow,
        label: hostedLabel(kbRow.name, hostedKbUrl(kbRow)),
      })),
      { title: 'Open Knowledge Base' },
    ));
  if (chosen) await env.openTab('', chosen);
}

/** Pull Subscribed Knowledge Bases (parity item KB-29). */
export async function pullKnowledgeBases(env: KbFlowEnvironment): Promise<void> {
  const { kb, prompts, notifier } = parts(env);
  if (!(await checkTool(env))) return;
  const pulled = await background(prompts, 'Pulling subscribed knowledge bases', (operation) =>
    kb.pull(undefined, operation),
  );
  if (pulled.kind === 'cancelled') return;
  if (pulled.kind === 'failed') return void notifier.notify(pulled.message, 'error');
  const { result, pulls } = pulled.value;
  const summary = pullSummary(pulls);
  if (result.ok) void notifier.notify(`Pull finished.${summary ? `\n${summary}` : ''}`);
  else {
    void notifier.notify(
      `Pull did not finish for every subscription.\n${summary === '' ? result.failureMessage() : summary}`,
      'warning',
    );
  }
}

/** Sync Knowledge Base (parity item KB-30): plan, confirm the estimate, run. */
export async function syncKnowledgeBase(env: KbFlowEnvironment): Promise<void> {
  const { kb, prompts, notifier } = parts(env);
  if (!(await checkTool(env))) return;
  // `planSync` and `sync` are the knowledge base's own operation, not synchronous file system calls.
  /* eslint-disable no-restricted-syntax */
  const planned = await background(prompts, 'Planning the knowledge base sync', (operation) =>
    kb.planSync(operation),
  );
  /* eslint-enable no-restricted-syntax */
  if (planned.kind === 'cancelled') return;
  if (planned.kind === 'failed') return void notifier.notify(planned.message, 'error');
  const plan = planned.value;
  if (isEmptyPlan(plan)) {
    void notifier.notify('The knowledge base is up to date; there is nothing to sync.');
    return;
  }
  const yes = await prompts.confirm({
    title: 'Sync the knowledge base?',
    message: planDetails(plan, kb.budget()),
    level: 'cost',
    confirmLabel: 'Run',
  });
  if (!yes) return;
  const synced = await background(prompts, 'Syncing the knowledge base', (operation) =>
    kb.sync(undefined, operation),
  );
  if (synced.kind === 'cancelled') return;
  if (synced.kind === 'failed') return void notifier.notify(synced.message, 'error');
  if (synced.value.ok) void notifier.notify('Sync finished.', 'info', [openAction(env)]);
  else void notifier.notify(`Sync did not finish: ${synced.value.failureMessage()}`, 'error');
}

/**
 * Add to Knowledge Base (parity item KB-31). `files` are absolute paths of what the person selected; only the
 * `.pdf` and `.bib` files among them are added.
 */
export async function addToKnowledgeBase(
  env: KbFlowEnvironment,
  files: readonly string[],
): Promise<void> {
  const { kb, prompts, notifier } = parts(env);
  const selected = files.filter((file) => isKnowledgeBaseFile(file));
  if (selected.length === 0) return;
  if (!(await checkTool(env))) return;
  const planned = await background(prompts, 'Planning the addition', (operation) =>
    kb.planAdd(selected, operation),
  );
  if (planned.kind === 'cancelled') return;
  if (planned.kind === 'failed') return void notifier.notify(planned.message, 'error');
  const yes = await prompts.confirm({
    title: `Add ${selected.length} file(s) to the knowledge base?`,
    message: `Files that likely duplicate a paper already there are skipped.\n\n${planDetails(planned.value, kb.budget())}`,
    level: 'cost',
    confirmLabel: 'Run',
  });
  if (!yes) return;
  const added = await background(prompts, 'Adding papers to the knowledge base', (operation) =>
    kb.add(selected, undefined, operation),
  );
  if (added.kind === 'cancelled') return;
  if (added.kind === 'failed') return void notifier.notify(added.message, 'error');
  if (added.value.ok) void notifier.notify('Added the papers.', 'info', [openAction(env)]);
  else void notifier.notify(`Adding did not finish: ${added.value.failureMessage()}`, 'error');
}

/** Connect Agents to Knowledge Base (parity item KB-32). */
export async function connectAgentsToKnowledgeBase(env: KbFlowEnvironment): Promise<void> {
  const { kb, prompts, notifier } = parts(env);
  if (!(await checkTool(env))) return;
  const connected = await background(
    prompts,
    'Connecting agents to the knowledge base',
    (operation) => kb.connectAgents(operation),
  );
  if (connected.kind === 'cancelled') return;
  if (connected.kind === 'failed') return void notifier.notify(connected.message, 'error');
  void notifier.notify(
    `Claude Code in this project now has the acadus-kb skill and MCP server:\n${connected.value.join('\n')}`,
  );
}
