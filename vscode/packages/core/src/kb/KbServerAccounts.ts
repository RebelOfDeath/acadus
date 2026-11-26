import {
  type Clock,
  type KbServerEntry,
  SecretKeys,
  type SecretStore,
  type StateStore,
  serviceKey,
} from '../contracts';
import { KbServers } from './KbServers';

export const KbServerAccountsKey = serviceKey<KbServerAccounts>('acadus.kbServerAccounts');

/**
 * Personal access tokens for acadus-kb org servers (in `SecretStore`, key `acadus.kb.pat:<server url>`) and
 * the list of servers the user signed in to (in global state: address and account name only). One token per
 * server address, shared by every project that signs in to it. A token is never written to a project file,
 * a setting, a log, or a command line; processes that need one get it through an environment variable.
 * Kotlin: `settings/KbServerCredentials.kt` (`KbServerCredentials`, `KbServerSettings`, `KbServerEntry`).
 */
export class KbServerAccounts {
  constructor(
    private readonly secrets: SecretStore,
    private readonly state: StateStore,
    private readonly clock: Clock,
  ) {}

  /** The secret key for `serverUrl`, the same for `https://kb.example.org` and `https://kb.example.org/`. */
  credentialKey(serverUrl: string): string | undefined {
    const url = KbServers.normalize(serverUrl);
    return url === undefined ? undefined : SecretKeys.kbAccessToken(url);
  }

  async resolvePat(serverUrl: string): Promise<string | undefined> {
    const key = this.credentialKey(serverUrl);
    if (key === undefined) return undefined;
    const value = await this.secrets.get(key);
    return value !== undefined && value.trim() !== '' ? value : undefined;
  }

  /** Stores `pat` (trimmed), or removes the entry for `undefined` and blank text. A server address that does not normalise stores nothing. */
  async storePat(serverUrl: string, pat: string | undefined): Promise<void> {
    const key = this.credentialKey(serverUrl);
    if (key === undefined) return;
    await this.secrets.set(key, pat === undefined || pat.trim() === '' ? undefined : pat.trim());
  }

  // --- The list of signed-in servers (no secrets) -------------------------------------------------

  all(): readonly KbServerEntry[] {
    return this.state.get('acadus.kb.servers');
  }

  entry(serverUrl: string): KbServerEntry | undefined {
    const url = KbServers.normalize(serverUrl);
    if (url === undefined) return undefined;
    return this.all().find((e) => KbServers.normalize(e.url) === url);
  }

  /** Records a successful sign-in: remembers the server and clears an earlier rejection. */
  async signedIn(serverUrl: string, email: string): Promise<void> {
    const url = KbServers.normalize(serverUrl);
    if (url === undefined) return;
    await this.upsert(url, (entry) => ({
      ...entry,
      url,
      email,
      rejected: false,
      checkedAt: new Date(this.clock.now()).toISOString(),
    }));
  }

  /** Remembers `serverUrl` without an account name, for a token the user entered but has not checked. `newToken` clears an earlier rejection. */
  async remember(serverUrl: string, newToken: boolean): Promise<void> {
    const url = KbServers.normalize(serverUrl);
    if (url === undefined) return;
    await this.upsert(url, (entry) =>
      newToken ? { ...entry, url, rejected: false, email: '' } : { ...entry, url },
    );
  }

  /** Flags a 401 on the stored token and keeps the entry (and the token) so the user can replace it. */
  async markRejected(serverUrl: string): Promise<void> {
    const url = KbServers.normalize(serverUrl);
    if (url === undefined) return;
    await this.upsert(url, (entry) => ({
      ...entry,
      url,
      rejected: true,
      checkedAt: new Date(this.clock.now()).toISOString(),
    }));
  }

  /** Clears the rejected flag of a server that has an entry, for a pull that went through. */
  async clearRejected(serverUrl: string): Promise<void> {
    const entry = this.entry(serverUrl);
    if (entry === undefined || !entry.rejected) return;
    await this.upsert(entry.url, (e) => ({ ...e, rejected: false }));
  }

  isRejected(serverUrl: string): boolean {
    return this.entry(serverUrl)?.rejected === true;
  }

  /** Removes the list entry. The token is removed with `storePat(url, undefined)`. */
  async forget(serverUrl: string): Promise<void> {
    const url = KbServers.normalize(serverUrl);
    if (url === undefined) return;
    await this.state.update(
      'acadus.kb.servers',
      this.all().filter((e) => KbServers.normalize(e.url) !== url),
    );
  }

  private async upsert(
    url: string,
    change: (entry: KbServerEntry) => KbServerEntry,
  ): Promise<void> {
    const entries = [...this.all()];
    const index = entries.findIndex((e) => KbServers.normalize(e.url) === url);
    const current: KbServerEntry =
      index >= 0 && entries[index]
        ? entries[index]
        : { url, email: '', rejected: false, checkedAt: '' };
    const next = change(current);
    if (index >= 0) entries[index] = next;
    else entries.push(next);
    await this.state.update('acadus.kb.servers', entries);
  }
}
