import { createHash } from 'node:crypto';
import type { ProjectTree } from '../contracts/fs';
import type { JsonObject } from '../model/json';
import type { EnvironmentIdentity } from '../model/runRecord';
import type { Producer } from '../model/provenance';
import { encodeCanonicalJson, FingerprintError } from './CanonicalJson';
import { JsonObjectNode } from './LosslessJson';
import { globMatcher, GlobSyntaxError } from './globMatcher';

/** The environment kinds a version 2 inputs hash accepts. Kotlin: `InputsHash.ENV_KINDS`. */
export const ENV_KINDS: readonly string[] = [
  'bare',
  'venv',
  'uv',
  'conda',
  'modules',
  'docker',
  'podman',
  'apptainer',
];

/** Whether `path` is a glob pattern (it holds `*`, `?` or `[`). Kotlin: `InputsHash.isGlob`. */
export function isGlob(path: string): boolean {
  return /[*?[]/.test(path);
}

const HASH_CONCURRENCY = 16;

/**
 * The paths of the first section of the inputs hash, sorted by UTF-16 code units and without duplicates: the
 * explicit inputs, the script unless it is already an input, each argument that does not start with `-` and names a
 * file or folder, and every file that matches an input glob. Folders and missing paths stay in the list; hashing
 * skips them. Kotlin: `InputsHash.inputPaths`.
 */
export async function inputPaths(tree: ProjectTree, producer: Producer): Promise<string[]> {
  const explicit = producer.inputs.filter((input) => !isGlob(input));
  const globs = producer.inputs.filter(isGlob);
  const paths = new Set<string>(explicit);
  if (producer.script.length > 0 && !producer.inputs.includes(producer.script))
    paths.add(producer.script);
  for (const arg of producer.args) {
    if (!arg.startsWith('-') && (await tree.exists(arg))) paths.add(arg);
  }
  if (globs.length > 0) {
    let matchers: ((path: string) => boolean)[];
    try {
      matchers = globs.map(globMatcher);
    } catch (error) {
      if (error instanceof GlobSyntaxError) {
        throw new FingerprintError(
          `An input glob of producer '${producer.id}' is not valid: ${error.message}`,
        );
      }
      throw error;
    }
    for await (const rel of tree.walk()) {
      if (matchers.some((matches) => matches(rel))) paths.add(rel);
    }
  }
  return [...paths].sort();
}

async function common(
  tree: ProjectTree,
  producer: Producer,
): Promise<ReturnType<typeof createHash>> {
  const digest = createHash('sha256');
  const paths = await inputPaths(tree, producer);
  // Hash files a few at a time; the digest takes them in path order.
  for (let start = 0; start < paths.length; start += HASH_CONCURRENCY) {
    const batch = paths.slice(start, start + HASH_CONCURRENCY);
    const hashes = await Promise.all(batch.map((path) => tree.fileHash(path)));
    batch.forEach((path, i) => {
      const hash = hashes[i];
      if (hash === null || hash === undefined) return;
      digest.update(path, 'utf8');
      digest.update(hash, 'ascii');
    });
  }
  if (producer.args.length > 0) digest.update(producer.args.join('\u0000'), 'utf8');
  const envKeys = Object.keys(producer.env).sort();
  if (envKeys.length > 0) {
    digest.update(envKeys.map((key) => `${key}=${producer.env[key] ?? ''}`).join('\u0000'), 'utf8');
  }
  return digest;
}

function finish(digest: ReturnType<typeof createHash>): string {
  return `sha256:${digest.digest('hex')}`;
}

/**
 * Version 2: sections 1 to 3, then `NUL "environment:" kind ";" identity`, the params, and the seed. Throws a
 * {@link FingerprintError} for an unknown environment kind, an empty identity, or params that cannot be hashed.
 * Kotlin: `InputsHash.v2`.
 */
export async function inputsHashV2(
  tree: ProjectTree,
  producer: Producer,
  environment: EnvironmentIdentity,
  params?: JsonObject | JsonObjectNode | null,
  seed?: number | null,
): Promise<string> {
  if (!ENV_KINDS.includes(environment.kind)) {
    throw new FingerprintError(
      `environment kind '${environment.kind}' is not one of ${ENV_KINDS.join(', ')}`,
    );
  }
  if (environment.identity.length === 0) {
    throw new FingerprintError('an environment identity needs a non-empty identity');
  }
  const digest = await common(tree, producer);
  digest.update(`\u0000environment:${environment.kind};${environment.identity}`, 'utf8');
  const paramCount =
    params === null || params === undefined
      ? 0
      : params instanceof JsonObjectNode
        ? params.entries.size
        : Object.keys(params).length;
  if (params !== null && params !== undefined && paramCount > 0) {
    digest.update(`\u0000params:${encodeCanonicalJson(params)}`, 'utf8');
  }
  if (seed !== null && seed !== undefined) digest.update(`\u0000seed:${String(seed)}`, 'utf8');
  return finish(digest);
}

/**
 * Version 1: sections 1 to 3, then `envSignature` (`interpreter:<path>;version:<text>`). Kept to check fingerprints
 * written before version 2. Kotlin: `InputsHash.v1`.
 */
export async function inputsHashV1(
  tree: ProjectTree,
  producer: Producer,
  envSignature: string,
): Promise<string> {
  const digest = await common(tree, producer);
  digest.update(envSignature, 'utf8');
  return finish(digest);
}
