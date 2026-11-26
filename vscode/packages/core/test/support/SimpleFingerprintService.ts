import path from 'node:path';
import type { AcadusWorkspace } from '../../src/contracts/workspace';
import type { FingerprintService } from '../../src/contracts/services';
import type { ArtifactDecl, Fingerprint, Producer } from '../../src/model/provenance';
import { compileGlob, isGlobInput } from '../../src/graph/glob';
import { formatValue, formatValueStrict, selectValue } from '../../src/manifest';
import type { FingerprintCapabilities } from '../../src/staleness';
import { FileSystemTree } from '../../src/node/FileSystemTree';
import { sha256Hash } from '../../src/node/hash';

/**
 * A stand-in for workstream C1's `FingerprintService`, enough to test the graph and the staleness detector:
 * the inputs hash covers the script, the explicit inputs and the files matched by input globs (found with one
 * walk per pass), and a version 1 hash is a different function of the same files, so the two are never equal.
 * It counts walks and file reads so tests can assert what a pass costs.
 */
export class SimpleFingerprintService implements FingerprintService, FingerprintCapabilities {
  walks = 0;
  hashedFiles = 0;
  inputsHashCalls = 0;
  private readonly hashes = new Map<string, string>();
  private passDepth = 0;
  private walkMemo: Promise<string[]> | undefined;
  private readonly tree: FileSystemTree;
  /** Fingerprint versions `supports` accepts. */
  supported = new Set([1, 2]);

  constructor(private readonly workspace: AcadusWorkspace) {
    this.tree = new FileSystemTree(workspace.platform.fs, workspace.root, this.hashes);
  }

  async inPass<T>(work: () => Promise<T>): Promise<T> {
    if (this.passDepth === 0) this.walkMemo = undefined;
    this.passDepth++;
    try {
      return await work();
    } finally {
      this.passDepth--;
      if (this.passDepth === 0) this.walkMemo = undefined;
    }
  }

  supports(version: number): boolean {
    return this.supported.has(version);
  }

  private files(): Promise<string[]> {
    const walk = async (): Promise<string[]> => {
      this.walks++;
      const out: string[] = [];
      for await (const rel of this.tree.walk()) out.push(rel);
      return out;
    };
    if (this.passDepth === 0) return walk();
    this.walkMemo ??= walk();
    return this.walkMemo;
  }

  private async inputPaths(producer: Producer): Promise<string[]> {
    const paths = new Set<string>(producer.inputs.filter((input) => !isGlobInput(input)));
    if (producer.script.length > 0) paths.add(producer.script);
    const globs = producer.inputs.filter(isGlobInput).flatMap((glob) => compileGlob(glob) ?? []);
    if (globs.length > 0) {
      for (const rel of await this.files())
        if (globs.some((matches) => matches(rel))) paths.add(rel);
    }
    return [...paths].sort();
  }

  private async hashOf(producer: Producer, label: string): Promise<string> {
    const parts: string[] = [label];
    for (const rel of await this.inputPaths(producer)) {
      this.hashedFiles++;
      const hash = await this.tree.fileHash(rel);
      if (hash !== null) parts.push(`${rel}\0${hash}`);
    }
    parts.push(producer.args.join('\0'), JSON.stringify(producer.env));
    return sha256Hash(parts.join('\n'));
  }

  async inputsHash(producer: Producer): Promise<string> {
    this.inputsHashCalls++;
    return this.hashOf(producer, 'v2');
  }

  async inputsHashV1(producer: Producer): Promise<string> {
    return this.hashOf(producer, 'v1');
  }

  async currentInputsHash(producer: Producer, version: number): Promise<string> {
    return version === 1 ? this.inputsHashV1(producer) : this.inputsHash(producer);
  }

  async inputsHashMatches(producer: Producer, fingerprint: Fingerprint): Promise<boolean> {
    if (fingerprint.fingerprintVersion === 2) {
      return (await this.inputsHash(producer)) === fingerprint.inputsHash;
    }
    if (fingerprint.fingerprintVersion === 1) {
      return (await this.inputsHashV1(producer)) === fingerprint.inputsHash;
    }
    return false;
  }

  async outputHash(artifact: ArtifactDecl): Promise<string> {
    const rel = artifact.path;
    if (
      artifact.kind === 'value' &&
      artifact.selector !== null &&
      artifact.selector !== undefined
    ) {
      const text = await this.readOutput(rel);
      if (text === undefined) return '';
      const value = selectValue(text, artifact.selector);
      if (value === null) return '';
      try {
        return sha256Hash(formatValueStrict(value, artifact.format));
      } catch {
        return '';
      }
    }
    return (await this.tree.fileHash(rel)) ?? '';
  }

  async extractFormattedValue(artifact: ArtifactDecl): Promise<string | undefined> {
    if (
      artifact.kind !== 'value' ||
      artifact.selector === null ||
      artifact.selector === undefined
    ) {
      return undefined;
    }
    const text = await this.readOutput(artifact.path);
    if (text === undefined) return undefined;
    const value = selectValue(text, artifact.selector);
    return value === null ? undefined : formatValue(value, artifact.format);
  }

  private async readOutput(rel: string): Promise<string | undefined> {
    try {
      return await this.workspace.platform.fs.readText(
        path.join(this.workspace.root, ...rel.split('/')),
      );
    } catch {
      return undefined;
    }
  }

  invalidateCache(): void {
    this.hashes.clear();
  }
}
