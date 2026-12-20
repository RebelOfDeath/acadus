import { serviceKey } from '../contracts';
import { KnowledgeBaseError } from './errors';
import type { KbServerAccounts } from './KbServerAccounts';
import {
  type KbServerClient,
  type KbServerKb,
  type KbServerMe,
  type KbServerResult,
  serverResultProblem,
} from './KbServerClient';
import { KbServers } from './KbServers';

export const KbServerSessionKey = serviceKey<KbServerSession>('acadus.kbServerSession');

/**
 * Signing in to an org server: checks a token with `/api/me` and keeps the list of signed-in servers in
 * step with what the server said. A 401 flags the server as rejected and leaves the stored token where it
 * is, so the settings can tell the user to replace it; a later success clears the flag. Kotlin:
 * `engine/kb/KbServerSession.kt`.
 */
export class KbServerSession {
  constructor(
    private readonly client: Pick<KbServerClient, 'me'>,
    private readonly accounts: KbServerAccounts,
  ) {}

  /** Checks `pat` against `server` and records the outcome. */
  async verify(server: string, pat: string): Promise<KbServerResult<KbServerMe>> {
    const result = await this.client.me(server, pat);
    if (result.kind === 'ok') await this.accounts.signedIn(server, result.value.email);
    else if (result.kind === 'rejected') await this.accounts.markRejected(server);
    return result;
  }

  /** The token stored for `server`, or a {@link KnowledgeBaseError} that says how to sign in. */
  async requirePat(server: string): Promise<string> {
    const pat = await this.accounts.resolvePat(server);
    if (pat === undefined) {
      throw new KnowledgeBaseError(
        `You are not signed in to ${server}. Enter an access token with the command "Acadus: Sign In to Knowledge Base Server".`,
      );
    }
    return pat;
  }

  /** `/api/me` with the stored token; failures become a {@link KnowledgeBaseError} with the user-facing message. */
  async me(server: string): Promise<KbServerMe> {
    const result = await this.verify(server, await this.requirePat(server));
    if (result.kind === 'ok') return result.value;
    throw new KnowledgeBaseError(serverResultProblem(result) ?? 'The server did not answer.');
  }

  /** The knowledge bases the stored token can read on `server`. */
  async readable(server: string): Promise<readonly KbServerKb[]> {
    return (await this.me(server)).kbs;
  }

  /** The address of the knowledge base `slug` on `server`. */
  kbUrl(server: string, slug: string): string {
    return KbServers.kbUrl(server, slug);
  }
}
