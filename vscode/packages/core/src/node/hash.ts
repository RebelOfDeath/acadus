import { createHash } from 'node:crypto';

/** Lower-case hex SHA-256 of `data`. */
export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/** `sha256:` plus the digest of `data`, the form fingerprints use. */
export function sha256Hash(data: string | Uint8Array): string {
  return `sha256:${sha256Hex(data)}`;
}

/** The chunk size of streamed hashing. */
export const HASH_CHUNK_BYTES = 64 * 1024;
