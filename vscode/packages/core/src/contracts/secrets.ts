/**
 * Secret storage (the OS keychain through VS Code's `SecretStorage`). Replaces `PasswordSafe`. Secrets of
 * the Kotlin plugin are not migrated. A secret never goes into a setting, a log line, a command line
 * argument, a job record or an error message; processes that need one get it through their environment.
 *
 * Keys are listed in {@link SecretKeys}. The service name `Acadus` of the Kotlin plugin has no counterpart
 * here: all keys belong to the extension's storage.
 */
export interface SecretStore {
  /** The stored value, or `undefined`. An empty stored value reads as `undefined`. */
  get(key: string): Promise<string | undefined>;
  /** Store a value; `undefined` or an empty string deletes the entry. */
  set(key: string, value: string | undefined): Promise<void>;
}

/**
 * The secret keys, the same strings the Kotlin plugin used with its password safe (see
 * `tools/parity/settings.md`, SET-19).
 */
export const SecretKeys = {
  /** The HTTP AI engine's API key. */
  aiApiKey: 'acadus.ai.apiKey',
  /** The Overleaf git token for one remote URL. */
  overleafToken: (remoteUrl: string): string => `acadus.overleaf.token:${remoteUrl}`,
  /** The account-wide Overleaf token used when a project has none of its own. */
  overleafDefaultToken: 'acadus.overleaf.token:default',
  /** An acadus-kb org server access token, for the normalised server address. */
  kbAccessToken: (serverUrl: string): string => `acadus.kb.pat:${serverUrl}`,
} as const;
