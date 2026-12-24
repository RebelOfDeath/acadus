import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import type { FingerprintService } from '../contracts/services';
import type { AcadusWorkspace } from '../contracts/workspace';
import { serviceKey } from '../contracts/workspace';
import type { ProjectTree } from '../contracts/fs';
import type { JsonObject } from '../model/json';
import {
  producerRunKind,
  type ArtifactDecl,
  type Fingerprint,
  type Producer,
} from '../model/provenance';
import type { EnvironmentIdentity } from '../model/runRecord';
import { FileSystemTree } from '../node/FileSystemTree';
import {
  InterpreterLocatorKey,
  type InterpreterLocator,
  type PathInterpreterCache,
  resolveInterpreter,
  VirtualEnvLocator,
} from './InterpreterLocator';
import { inputsHashV1, inputsHashV2 } from './InputsHash';
import {
  declaredVersion,
  identityString,
  identityValue,
  languageInterpreter,
  type LanguageSpec,
  languageSpec,
  parseLanguageVersion,
  toolchainLine,
  toolchainOf,
  TOOLCHAIN_TIMEOUT_MS,
} from './LanguageIdentity';
import { kotlinTrim } from './kotlinText';
import { outputHashOf, valueFileText } from './OutputHash';
import { WalkOnce } from './ProjectTrees';
import { extractValue, formatValue } from './selectors';

/** The version `inputsHash` computes and new fingerprints record. Kotlin: `FingerprintService.VERSION`. */
export const FINGERPRINT_VERSION = 2;

/** The version of fingerprints written before the field existed. Kotlin: `FingerprintService.LEGACY_VERSION`. */
export const LEGACY_FINGERPRINT_VERSION = 1;

/** Lockfiles whose bytes stand for the project's dependencies in the environment identity, the first one found. */
export const LOCKFILES: readonly string[] = [
  'uv.lock',
  'poetry.lock',
  'pdm.lock',
  'Pipfile.lock',
  'requirements.lock',
  'conda-lock.yml',
];

/** The LaTeX engines the plugin's settings offer; the legacy version 1 signature ends with the engine chosen at the time. */
const LEGACY_LATEX_ENGINES: readonly string[] = ['latexmk', 'pdflatex', 'xelatex', 'lualatex'];

const MAX_CACHED_HASHES = 20_000;
const RACY_WINDOW_MS = 2000;
const PYTHON_PROBE_TIMEOUT_MS = 15_000;

/** What checking a recorded fingerprint against the project says. */
export interface FingerprintCheck {
  /** The recorded inputs hash is the one the project's inputs give now, under the rules of the version that recorded it. */
  readonly matches: boolean;
  /** `fingerprintVersion` of the fingerprint. */
  readonly version: number;
  /** This build can compute hashes of that version (1 and 2). A fingerprint of another version never matches. */
  readonly supported: boolean;
  /**
   * The fingerprint is version 1 and does not match. A version 1 hash includes the interpreter's path and version
   * as the machine that recorded it saw them (and, for the oldest ones, an IDE setting), so a mismatch may only
   * mean that it was recorded by another environment, for example in PyCharm. The inputs may be unchanged. Regenerating
   * records a version 2 fingerprint, which is independent of the machine.
   */
  readonly recordedByAnotherEnvironment: boolean;
}

/**
 * The parts of the fingerprint service that C1 offers beyond the port in `contracts/services.ts`: the legacy version 1
 * form, the check with its reason, the environment identity, and passes. Kotlin: `FingerprintService`.
 */
export interface FingerprintServiceDetails extends FingerprintService {
  /** Whether `version` is a fingerprint version this build can compute (1 and 2). */
  supports(version: number): boolean;
  /** The version 1 inputs hash with this machine's interpreter signature of `producer` (`interpreter:<path>;version:<text>`). */
  inputsHashV1(producer: Producer): Promise<string>;
  /**
   * The version 1 hashes as fingerprints recorded them before per-producer signatures (`interpreter:<project interpreter>;version:<text>;latex-engine:<engine>`),
   * one for each LaTeX engine the plugin offers, since the engine was an IDE setting that a fingerprint does not name.
   */
  legacyInputsHashes(producer: Producer): Promise<string[]>;
  /**
   * Whether `producer`'s inputs still hash to `recorded`, under the rules of the `version` that recorded it. A version 1
   * hash is recomputed under version 1 (either signature it has used) and never compared with a version 2 hash; `false`
   * for a version this build does not know.
   */
  inputsHashMatchesAt(producer: Producer, recorded: string, version: number): Promise<boolean>;
  /** {@link FingerprintService.inputsHashMatches} with the reason, so a caller can say "recorded by another environment". */
  check(producer: Producer, fingerprint: Fingerprint): Promise<FingerprintCheck>;
  /** The inputs hash of the rules a fingerprint of `version` used, for display next to the recorded one; `''` for an unknown version. */
  currentInputsHash(producer: Producer, version: number): Promise<string>;
  /**
   * What the producer's environment is, without a machine path: `bare` with `python=<version>` of the interpreter it runs
   * under and `lock=<hash>` of the project's lockfile when it has one (`lock=sha256:...;python=3.12.4`). A version that
   * cannot be found is `python=unknown`, and the details say so.
   *
   * A producer of the `r`, `julia`, `matlab`, `octave` or `stata` kind has `<kind>=<version>` and `lock=<hash>` of the
   * language's lock file instead, and a `command` producer with a `toolchain` has `tool<N>=<first output line>` for each
   * toolchain command next to the Python pairs, as acadus-exp records them for a bare environment. The version commands run
   * once per session.
   */
  environmentIdentityFor(producer: Producer): Promise<EnvironmentIdentity>;
  /** {@link environmentIdentityFor} for the interpreter at `interpreterPath` (`undefined` when none is known). */
  environmentIdentity(interpreterPath: string | undefined): Promise<EnvironmentIdentity>;
  /** The environment half of the version 1 hash of `producer` as this machine computes it: `interpreter:<path>;version:<text>`. */
  environmentSignature(producer: Producer): Promise<string>;
  /**
   * Runs `block` as one pass over the project: every inputs hash computed inside it shares one walk, so a glob input is
   * walked once per pass, not once per artifact and signature. The files and rules are the same as outside a pass. Nested
   * calls join the outer pass.
   */
  inPass<T>(block: () => Promise<T>): Promise<T>;
}
export const FingerprintDetailsKey = serviceKey<FingerprintServiceDetails>(
  'acadus.fingerprint.details',
);

interface StampedValue<T> {
  readonly stamp: string;
  readonly value: T;
}

/** Formatted values by file, selector and format, shared by every instance (highlighting asks for one per pass). */
const formattedValues = new Map<string, StampedValue<ArtifactValue | null>>();

/** A value as its file holds it and as the manuscript shows it. */
interface ArtifactValue {
  readonly raw: string;
  readonly formatted: string;
}

export class FingerprintServiceImpl implements FingerprintServiceDetails {
  private readonly diskHashes = new Map<string, string>();
  private readonly valueHashes = new Map<string, StampedValue<string>>();
  private readonly interpreterOutput = new Map<string, Promise<string>>();
  private readonly commandOutput = new Map<
    string,
    Promise<{ stdout: string; stderr: string } | undefined>
  >();
  private readonly pathInterpreter: PathInterpreterCache = {};
  private readonly passTree = new AsyncLocalStorage<WalkOnce>();

  constructor(private readonly workspace: AcadusWorkspace) {}

  private get fs() {
    return this.workspace.platform.fs;
  }

  private get locator(): InterpreterLocator {
    return (
      this.workspace.tryGet(InterpreterLocatorKey) ??
      (this.fallbackLocator ??= new VirtualEnvLocator(this.workspace))
    );
  }
  private fallbackLocator: InterpreterLocator | undefined;

  private now(): number {
    return this.workspace.platform.clock.now();
  }

  // --- passes and trees --------------------------------------------------------------------

  async inPass<T>(block: () => Promise<T>): Promise<T> {
    if (this.passTree.getStore() !== undefined) return block();
    try {
      return await this.passTree.run(new WalkOnce(this.newTree()), block);
    } finally {
      this.trimCaches();
    }
  }

  /** Keeps the hash caches bounded; their keys carry the modification time, so dropping entries only costs a rehash. */
  private trimCaches(): void {
    if (this.diskHashes.size > MAX_CACHED_HASHES) this.diskHashes.clear();
    if (this.valueHashes.size > MAX_CACHED_HASHES) this.valueHashes.clear();
    if (formattedValues.size > MAX_CACHED_HASHES) formattedValues.clear();
  }

  private newTree(): ProjectTree {
    return new FileSystemTree(this.fs, this.workspace.root, this.diskHashes, () => this.now());
  }

  private tree(): ProjectTree {
    return this.passTree.getStore() ?? this.newTree();
  }

  // --- inputs hashes -----------------------------------------------------------------------

  supports(version: number): boolean {
    return version === FINGERPRINT_VERSION || version === LEGACY_FINGERPRINT_VERSION;
  }

  async inputsHash(
    producer: Producer,
    options: {
      environment?: EnvironmentIdentity;
      params?: JsonObject | null;
      seed?: number | null;
    } = {},
  ): Promise<string> {
    const environment = options.environment ?? (await this.environmentIdentityFor(producer));
    return inputsHashV2(this.tree(), producer, environment, options.params, options.seed);
  }

  async environmentSignature(producer: Producer): Promise<string> {
    const interpreter = await this.safeLocate(producer);
    return this.signatureOf(interpreter);
  }

  private async signatureOf(interpreter: string | undefined, suffix = ''): Promise<string> {
    const path = interpreter ?? 'python:path-unknown';
    return `interpreter:${path};version:${await this.interpreterVersion(path)}${suffix}`;
  }

  private async safeLocate(producer: Producer | null): Promise<string | undefined> {
    try {
      return await this.locator.locate(producer);
    } catch {
      return undefined;
    }
  }

  async inputsHashV1(producer: Producer): Promise<string> {
    return inputsHashV1(this.tree(), producer, await this.environmentSignature(producer));
  }

  async legacyInputsHashes(producer: Producer): Promise<string[]> {
    const project = await this.safeLocate(null);
    const tree = this.tree();
    const hashes: string[] = [];
    for (const engine of LEGACY_LATEX_ENGINES) {
      hashes.push(
        await inputsHashV1(
          tree,
          producer,
          await this.signatureOf(project, `;latex-engine:${engine}`),
        ),
      );
    }
    return hashes;
  }

  async inputsHashMatchesAt(
    producer: Producer,
    recorded: string,
    version: number,
  ): Promise<boolean> {
    if (version === FINGERPRINT_VERSION) return (await this.inputsHash(producer)) === recorded;
    if (version === LEGACY_FINGERPRINT_VERSION) {
      if ((await this.inputsHashV1(producer)) === recorded) return true;
      return (await this.legacyInputsHashes(producer)).includes(recorded);
    }
    return false;
  }

  inputsHashMatches(producer: Producer, fingerprint: Fingerprint): Promise<boolean> {
    return this.inputsHashMatchesAt(
      producer,
      fingerprint.inputsHash,
      fingerprint.fingerprintVersion,
    );
  }

  async check(producer: Producer, fingerprint: Fingerprint): Promise<FingerprintCheck> {
    const version = fingerprint.fingerprintVersion;
    const supported = this.supports(version);
    const matches = supported && (await this.inputsHashMatches(producer, fingerprint));
    return {
      matches,
      version,
      supported,
      recordedByAnotherEnvironment: version === LEGACY_FINGERPRINT_VERSION && !matches,
    };
  }

  async currentInputsHash(producer: Producer, version: number): Promise<string> {
    if (version === FINGERPRINT_VERSION) return this.inputsHash(producer);
    if (version === LEGACY_FINGERPRINT_VERSION) return this.inputsHashV1(producer);
    return '';
  }

  // --- environment -------------------------------------------------------------------------

  async environmentIdentityFor(producer: Producer): Promise<EnvironmentIdentity> {
    const kind = producerRunKind(producer);
    const language = languageSpec(kind);
    if (language !== undefined) return this.languageIdentity(producer, language);
    // The same resolution as the built-in runner (decision L20): the locator, then `python3` or `python` on PATH.
    let interpreter: string | undefined;
    try {
      interpreter = await resolveInterpreter(this.workspace, producer, this.pathInterpreter);
    } catch {
      interpreter = undefined;
    }
    const toolchain = kind === 'command' ? toolchainOf(producer.run) : undefined;
    if (toolchain === undefined) return this.environmentIdentity(interpreter);
    return this.toolchainIdentity(producer, interpreter, toolchain);
  }

  async environmentIdentity(interpreterPath: string | undefined): Promise<EnvironmentIdentity> {
    const { pairs, notes } = await this.pythonPairs(interpreterPath);
    return this.identityOf(pairs, notes);
  }

  private identityOf(pairs: Record<string, string>, notes: string[]): EnvironmentIdentity {
    const identity: EnvironmentIdentity = { kind: 'bare', identity: identityString(pairs) };
    if (notes.length > 0) identity.details = { note: notes.join(' ') };
    return identity;
  }

  /** `lock` and `python` of the interpreter, and the note when its version is unknown. */
  private async pythonPairs(
    interpreterPath: string | undefined,
  ): Promise<{ pairs: Record<string, string>; notes: string[] }> {
    const python = await this.pythonVersion(interpreterPath);
    const lock = await this.lockHash(LOCKFILES);
    const pairs: Record<string, string> = { python: python ?? 'unknown' };
    if (lock !== null) pairs['lock'] = lock;
    return {
      pairs,
      notes: python === null ? ["The interpreter's version could not be determined."] : [],
    };
  }

  /** What acadus-exp records for a bare run of an `r`, `julia`, `matlab`, `octave` or `stata` producer. */
  private async languageIdentity(
    producer: Producer,
    language: LanguageSpec,
  ): Promise<EnvironmentIdentity> {
    const lock = await this.lockHash(language.lockFiles);
    let version: string | undefined;
    if (language.versionArgs === undefined) {
      const declared = declaredVersion(producer.run);
      version = declared === undefined ? undefined : identityValue(declared);
    } else {
      const probe = await this.probe(
        [languageInterpreter(language, producer.run), ...language.versionArgs],
        producer.cwd ?? null,
        language.timeoutMs,
      );
      if (probe !== undefined) {
        // R printed its version on standard error before 4.2; MATLAB's answer is standard output alone.
        const output =
          language.kind === 'matlab' ? probe.stdout : `${probe.stdout}\n${probe.stderr}`;
        version = parseLanguageVersion(language, output);
        if (version !== undefined) version = identityValue(version);
      }
    }
    const pairs: Record<string, string> = { [language.kind]: version || 'unknown' };
    if (lock !== null) pairs['lock'] = lock;
    return this.identityOf(
      pairs,
      version ? [] : [`The ${language.label} version could not be determined.`],
    );
  }

  /** The identity of a `command` producer with a `toolchain`: the Python pairs as before and `tool<N>` for each command. */
  private async toolchainIdentity(
    producer: Producer,
    interpreter: string | undefined,
    toolchain: readonly (readonly string[])[],
  ): Promise<EnvironmentIdentity> {
    const { pairs, notes } = await this.pythonPairs(interpreter);
    let unknown = false;
    for (const [index, argv] of toolchain.entries()) {
      const probe = await this.probe(argv, producer.cwd ?? null, TOOLCHAIN_TIMEOUT_MS);
      const line = probe === undefined ? undefined : toolchainLine(probe.stdout, probe.stderr);
      pairs[`tool${index + 1}`] = line === undefined ? 'unknown' : identityValue(line);
      if (line === undefined) unknown = true;
    }
    if (unknown) notes.push('A toolchain command gave no version line.');
    return this.identityOf(pairs, notes);
  }

  /**
   * Runs a version command in the producer's working directory, once per command line in a session (a relative
   * executable path once per directory). `undefined` when it did not start, timed out or exited with a code other than 0.
   */
  private probe(
    argv: readonly string[],
    cwd: string | null,
    timeoutMs: number,
  ): Promise<{ stdout: string; stderr: string } | undefined> {
    const executable = argv[0] ?? '';
    const relative = /[\\/]/.test(executable) && !path.isAbsolute(executable);
    const key = `${relative ? (cwd ?? '') : ''}\u0000${argv.join('\u0000')}`;
    let probe = this.commandOutput.get(key);
    if (probe === undefined) {
      probe = this.workspace.platform.process
        .run({
          argv,
          cwd: this.workspace.resolve(...(cwd === null || cwd.length === 0 ? [] : [cwd])),
          timeoutMs,
        })
        .then((result) =>
          result.startError !== undefined || result.timedOut || result.exitCode !== 0
            ? undefined
            : { stdout: result.stdout, stderr: result.stderr },
        )
        .catch(() => undefined);
      this.commandOutput.set(key, probe);
    }
    return probe;
  }

  /** The hash of the first of `names` that exists at the project root, or `null`. */
  private async lockHash(names: readonly string[]): Promise<string | null> {
    const tree = this.tree();
    for (const name of names) {
      const hash = await tree.fileHash(name);
      if (hash !== null) return hash;
    }
    return null;
  }

  /** The output of `<interpreter> --version`, `unknown` when blank, `unavailable` when it cannot run. Probed once per path. */
  private interpreterVersion(interpreterPath: string): Promise<string> {
    if (interpreterPath.startsWith('python:')) return Promise.resolve('unknown');
    let probe = this.interpreterOutput.get(interpreterPath);
    if (probe === undefined) {
      probe = this.workspace.platform.process
        .run({ argv: [interpreterPath, '--version'], timeoutMs: PYTHON_PROBE_TIMEOUT_MS })
        .then((result) => {
          if (result.startError !== undefined) return 'unavailable';
          // Kotlin merges standard error into standard output; Python before 3.4 printed its version to standard error.
          const out = kotlinTrim(`${result.stdout}${result.stderr}`);
          return out.length > 0 ? out : 'unknown';
        })
        .catch(() => 'unavailable');
      this.interpreterOutput.set(interpreterPath, probe);
    }
    return probe;
  }

  /** `3.12.4` for `Python 3.12.4`, or `null` when no interpreter is known or its version cannot be read. */
  private async pythonVersion(interpreterPath: string | undefined): Promise<string | null> {
    if (interpreterPath === undefined || interpreterPath.trim().length === 0) return null;
    const raw = await this.interpreterVersion(interpreterPath);
    if (raw === 'unknown' || raw === 'unavailable') return null;
    const firstLine = raw.split(/\r\n|\n|\r/)[0] ?? '';
    const version = kotlinTrim(
      firstLine.startsWith('Python') ? firstLine.slice('Python'.length) : firstLine,
    );
    return version.length > 0 ? version : null;
  }

  // --- outputs -----------------------------------------------------------------------------

  /** `mtime:size`, and whether a rewrite within the clock's resolution could still go unseen. */
  private stampOf(stat: { mtimeMs: number; size: number }): { stamp: string; racy: boolean } {
    return {
      stamp: `${stat.mtimeMs}:${stat.size}`,
      racy: this.now() - stat.mtimeMs <= RACY_WINDOW_MS,
    };
  }

  async outputHash(artifact: ArtifactDecl): Promise<string> {
    const file = this.workspace.resolve(artifact.path);
    const stat = await this.fs.stat(file);
    if (stat === undefined || stat.type === 'directory') return '';
    if (
      artifact.kind === 'value' &&
      artifact.selector !== null &&
      artifact.selector !== undefined
    ) {
      // Formatting every value of a large results file is slow, so the hash is kept per file version.
      const key = `${file}\u0000${artifact.selector}\u0000${artifact.format ?? ''}`;
      const { stamp, racy } = this.stampOf(stat);
      const cached = this.valueHashes.get(key);
      if (cached?.stamp === stamp) return cached.value;
      let bytes: Uint8Array;
      try {
        bytes = await this.fs.readFile(file);
      } catch {
        return '';
      }
      // No hash when the selector finds nothing or the format is outside the set the run format fixes.
      const hash = outputHashOf(artifact, bytes) ?? '';
      if (!racy) this.valueHashes.set(key, { stamp, value: hash });
      return hash;
    }
    return (await this.tree().fileHash(artifact.path)) ?? '';
  }

  async extractFormattedValue(artifact: ArtifactDecl): Promise<string | undefined> {
    return (await this.valueOf(artifact))?.formatted;
  }

  async extractRawValue(artifact: ArtifactDecl): Promise<string | undefined> {
    return (await this.valueOf(artifact))?.raw;
  }

  private async valueOf(artifact: ArtifactDecl): Promise<ArtifactValue | undefined> {
    if (artifact.kind !== 'value' || artifact.selector === null || artifact.selector === undefined)
      return undefined;
    const file = this.workspace.resolve(artifact.path);
    const stat = await this.fs.stat(file);
    if (stat === undefined || stat.type === 'directory') return undefined;
    // Highlighting asks for every \acadusvalue on every pass, so the value is kept per file version.
    const key = `${file}\u0000${artifact.selector}\u0000${artifact.format ?? ''}`;
    const { stamp, racy } = this.stampOf(stat);
    const cached = formattedValues.get(key);
    if (cached?.stamp === stamp) return cached.value ?? undefined;
    let bytes: Uint8Array;
    try {
      bytes = await this.fs.readFile(file);
    } catch {
      return undefined;
    }
    const extracted = extractValue(valueFileText(bytes), artifact.selector);
    const value =
      extracted === null
        ? null
        : { raw: extracted, formatted: formatValue(extracted, artifact.format) };
    if (!racy) {
      if (formattedValues.size > MAX_CACHED_HASHES) formattedValues.clear();
      formattedValues.set(key, { stamp, value });
    }
    return value ?? undefined;
  }

  invalidateCache(): void {
    this.diskHashes.clear();
    this.valueHashes.clear();
  }
}
