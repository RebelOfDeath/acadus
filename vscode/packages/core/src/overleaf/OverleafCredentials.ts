import { SecretKeys, type SecretStore, serviceKey } from '../contracts';

/**
 * Overleaf git tokens in the secret store, keyed by remote URL, plus one account-wide default. Never
 * written to a project file. Kotlin: `OverleafCredentials` (a password safe there; the entries are not
 * shared with PyCharm, so the first use in VS Code asks for the token again).
 */
export class OverleafCredentials {
  constructor(private readonly secrets: SecretStore) {}

  /** The token stored for `remoteUrl`, or `undefined` when none or blank. */
  async resolveToken(remoteUrl: string): Promise<string | undefined> {
    return nonBlank(await this.secrets.get(SecretKeys.overleafToken(remoteUrl)));
  }

  /** Store the token for `remoteUrl`; a blank or missing token deletes the entry. */
  async storeToken(remoteUrl: string, token: string | null | undefined): Promise<void> {
    await this.secrets.set(SecretKeys.overleafToken(remoteUrl), nonBlank(token ?? undefined));
  }

  /** The account-wide token used when a remote has none of its own. */
  async resolveDefaultToken(): Promise<string | undefined> {
    return nonBlank(await this.secrets.get(SecretKeys.overleafDefaultToken));
  }

  async storeDefaultToken(token: string | null | undefined): Promise<void> {
    await this.secrets.set(SecretKeys.overleafDefaultToken, nonBlank(token ?? undefined));
  }
}

function nonBlank(value: string | undefined): string | undefined {
  return value !== undefined && value.trim() !== '' ? value : undefined;
}

export const OverleafCredentialsKey = serviceKey<OverleafCredentials>(
  'acadus.overleaf.credentials',
);
