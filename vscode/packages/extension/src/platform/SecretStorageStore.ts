import type { SecretStore } from '@acadus/core';

/** The part of `vscode.SecretStorage` that the store uses. */
export interface SecretStorageLike {
  get(key: string): PromiseLike<string | undefined>;
  store(key: string, value: string): PromiseLike<void>;
  delete(key: string): PromiseLike<void>;
}

/**
 * {@link SecretStore} over the editor's `SecretStorage` (the OS keychain). An empty value reads as missing
 * and storing an empty value deletes the entry, as the contract says. Values are never logged.
 */
export class SecretStorageStore implements SecretStore {
  constructor(private readonly storage: SecretStorageLike) {}

  async get(key: string): Promise<string | undefined> {
    const value = await this.storage.get(key);
    return value === undefined || value === '' ? undefined : value;
  }

  async set(key: string, value: string | undefined): Promise<void> {
    if (value === undefined || value === '') await this.storage.delete(key);
    else await this.storage.store(key, value);
  }
}
