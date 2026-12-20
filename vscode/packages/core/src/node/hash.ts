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

/** The id git gives a file's bytes as a blob (SHA-1 of `blob <size>`, a NUL and the bytes). */
export function gitBlobId(data: Uint8Array): string {
  return createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex');
}
