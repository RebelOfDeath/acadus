import {
  type AcadusWorkspace,
  KbServerAccountsKey,
  type KbServerEntry,
  type KbServerKb,
  KbServers,
  KbServerSessionKey,
  KnowledgeBaseServiceKey,
  serverResultProblem,
} from '@acadus/core';
import { background, TitledNotifier } from './background';
import { KB_TITLE } from './texts';

/** The servers a sign-in can name: the ones signed in before, the project's own, and the ones it subscribes to. */
export async function knownServers(workspace: AcadusWorkspace): Promise<string[]> {
  const kb = workspace.get(KnowledgeBaseServiceKey);
  const accounts = workspace.get(KbServerAccountsKey);
  const found = new Set<string>();
  const add = (url: string | undefined): void => {
    const normal = url === undefined ? undefined : KbServers.normalize(url);
    if (normal !== undefined) found.add(normal);
  };
  add(kb.serverUrl());
  for (const entry of accounts.all()) add(entry.url);
  for (const upstream of await kb.upstreams()) {
    const split = upstream.url === undefined ? undefined : KbServers.split(upstream.url);
    add(split?.server);
  }
  return [...found];
}

function serverLabel(
  entry: KbServerEntry | undefined,
  url: string,
): { label: string; description?: string } {
  if (entry === undefined || entry.email === '') return { label: url };
  return {
    label: url,
    description: entry.rejected ? `${entry.email}, token rejected` : entry.email,
  };
}

/** Ask which server: a pick among the known ones, with a row to type another. `undefined` when the person cancels. */
async function chooseServer(
  workspace: AcadusWorkspace,
  title: string,
): Promise<string | undefined> {
  const { prompts } = workspace.platform;
  const accounts = workspace.get(KbServerAccountsKey);
  const servers = await knownServers(workspace);
  const typed = Symbol('typed');
  let chosen: string | symbol | undefined;
  if (servers.length === 0) chosen = typed;
  else if (servers.length === 1) chosen = servers[0];
  else {
    chosen = await prompts.pick<string | symbol>(
      [
        ...servers.map((url) => ({ value: url, ...serverLabel(accounts.entry(url), url) })),
        { value: typed, label: 'Another server…' },
      ],
      { title },
    );
  }
  if (chosen === undefined) return undefined;
  if (typeof chosen === 'string') return chosen;
  const text = await prompts.input({
    title,
    prompt: "The server's address, for example https://kb.example.org.",
    placeholder: 'https://kb.example.org',
    validate: (value) => KbServers.problem(value),
  });
  return text === undefined ? undefined : (KbServers.normalize(text) ?? undefined);
}

/**
 * Sign In to Knowledge Base Server (parity item ACT-108): asks for the access token, checks it with `/api/me`, and
 * keeps it in the secret store only when the server accepts it. The report names the account and the number of
 * knowledge bases the token can read.
 */
export async function signInToServer(
  workspace: AcadusWorkspace,
  server?: string,
): Promise<boolean> {
  const { prompts } = workspace.platform;
  const notifier = new TitledNotifier(prompts, KB_TITLE);
  const url =
    server !== undefined
      ? KbServers.normalize(server)
      : await chooseServer(workspace, 'Sign in to a knowledge base server');
  if (url === undefined) return false;
  const problem = KbServers.problem(url);
  if (problem !== undefined) {
    void notifier.notify(problem, 'error');
    return false;
  }
  const token = await prompts.input({
    title: `Access token for ${url}`,
    prompt: "Create one on the server's My tokens page. It is kept in the system keychain.",
    password: true,
    validate: (value) => (value.trim() === '' ? 'Enter the access token.' : undefined),
  });
  if (token === undefined || token.trim() === '') return false;
  const session = workspace.get(KbServerSessionKey);
  const verified = await background(prompts, `Checking the token with ${url}`, () =>
    session.verify(url, token.trim()),
  );
  if (verified.kind === 'cancelled') return false;
  if (verified.kind === 'failed') {
    void notifier.notify(verified.message, 'error');
    return false;
  }
  const result = verified.value;
  if (result.kind !== 'ok') {
    void notifier.notify(serverResultProblem(result) ?? 'The server did not answer.', 'error');
    return false;
  }
  await workspace.get(KbServerAccountsKey).storePat(url, token.trim());
  const count = result.value.kbs.length;
  void notifier.notify(`Signed in as ${result.value.email}; ${count} knowledge base(s) readable.`);
  return true;
}

/** Sign Out of Knowledge Base Server (parity item ACT-108): after a confirmation, removes the stored token and the list entry. */
export async function signOutOfServer(
  workspace: AcadusWorkspace,
  server?: string,
): Promise<boolean> {
  const { prompts } = workspace.platform;
  const notifier = new TitledNotifier(prompts, KB_TITLE);
  const accounts = workspace.get(KbServerAccountsKey);
  let url = server === undefined ? undefined : KbServers.normalize(server);
  if (url === undefined) {
    const signedIn = accounts.all();
    if (signedIn.length === 0) {
      void notifier.notify('You are not signed in to any knowledge base server.');
      return false;
    }
    url =
      signedIn.length === 1
        ? signedIn[0]?.url
        : await prompts.pick(
            signedIn.map((entry) => ({ value: entry.url, ...serverLabel(entry, entry.url) })),
            { title: 'Sign out of a knowledge base server' },
          );
  }
  if (url === undefined) return false;
  const yes = await prompts.confirm({
    title: `Sign out of ${url}?`,
    message:
      'The stored access token is removed from the keychain. Subscriptions stay in acadus-kb.toml and need a new sign-in to pull.',
    level: 'danger',
    confirmLabel: 'Sign Out',
  });
  if (!yes) return false;
  await accounts.storePat(url, undefined);
  await accounts.forget(url);
  void notifier.notify(`Signed out of ${url}.`);
  return true;
}

/**
 * Update Knowledge Base Subscriptions (parity item ACT-108): a multi-select of the knowledge bases the stored token
 * can read, with the subscribed ones checked. The checked ones are subscribed, and the unchecked ones that were
 * subscribed are unsubscribed.
 */
export async function manageSubscriptions(workspace: AcadusWorkspace): Promise<boolean> {
  const { prompts } = workspace.platform;
  const notifier = new TitledNotifier(prompts, KB_TITLE);
  const kb = workspace.get(KnowledgeBaseServiceKey);
  const session = workspace.get(KbServerSessionKey);
  const server = await chooseServer(workspace, 'Update knowledge base subscriptions');
  if (server === undefined) return false;
  const loaded = await background(
    prompts,
    `Listing the knowledge bases of ${server}`,
    async () => ({
      readable: await session.readable(server),
      subscribed: await kb.subscriptionsOn(server),
    }),
  );
  if (loaded.kind === 'cancelled') return false;
  if (loaded.kind === 'failed') {
    void notifier.notify(loaded.message, 'error');
    return false;
  }
  const { readable, subscribed } = loaded.value;
  const slugOf = (url: string | undefined): string | undefined =>
    url === undefined ? undefined : KbServers.split(url)?.slug;
  const subscribedSlugs = new Set(subscribed.map((upstream) => slugOf(upstream.url)));
  if (readable.length === 0 && subscribed.length === 0) {
    void notifier.notify(`The token for ${server} can read no knowledge base.`, 'warning');
    return false;
  }
  const chosen = await prompts.pickMany<KbServerKb>(
    readable.map((entry) => ({
      value: entry,
      label: entry.name === '' ? entry.slug : entry.name,
      description: `${entry.slug}, ${entry.role}`,
      picked: subscribedSlugs.has(entry.slug),
    })),
    { title: `Subscribe to knowledge bases of ${server}` },
  );
  if (chosen === undefined) return false;
  const wanted = new Set(chosen.map((entry) => entry.slug));
  const toAdd = chosen.filter((entry) => !subscribedSlugs.has(entry.slug));
  const toRemove = subscribed.filter((upstream) => {
    const slug = slugOf(upstream.url);
    return slug === undefined || !wanted.has(slug);
  });
  const changed = await background(prompts, 'Updating the subscriptions', async (operation) => {
    const added = toAdd.length > 0 ? await kb.subscribe(server, toAdd, operation) : [];
    if (toRemove.length > 0)
      await kb.unsubscribe(
        toRemove.map((upstream) => upstream.name),
        operation,
      );
    return added;
  });
  if (changed.kind === 'cancelled') return false;
  if (changed.kind === 'failed') {
    void notifier.notify(changed.message, 'error');
    return false;
  }
  void notifier.notify(
    `Subscribed to ${changed.value.length} knowledge base(s), unsubscribed from ${toRemove.length}.`,
  );
  return true;
}
