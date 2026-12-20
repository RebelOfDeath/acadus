import type { FingerprintService } from '../contracts/services';
import { FingerprintServiceKey } from '../contracts/services';
import type { AcadusWorkspace } from '../contracts/workspace';
import { FingerprintDetailsKey, type FingerprintCheck } from '../runformat/FingerprintService';
import type { Fingerprint, Producer } from '../model/provenance';
import type { EnvironmentIdentity } from '../model/runRecord';

/**
 * What the staleness detector and Explain Freshness use of a `FingerprintService` beyond the port. The
 * Kotlin service has these members; the port (`contracts/services.ts`) lists the ones other services call.
 * Each is optional here: the detector uses it when the implementation has it and has a fallback when not,
 * so workstream C1's service and a test double both work.
 */
export interface FingerprintCapabilities {
  /** Run `work` as one pass: every inputs hash computed inside shares one project walk. Kotlin: `inPass`. */
  inPass?<T>(work: () => Promise<T>): Promise<T>;
  /** Whether fingerprints of `version` can be checked. Kotlin: `supports`. The fallback is 1 and 2. */
  supports?(version: number): boolean;
  /**
   * The inputs hash of `producer` under the rules of fingerprint `version`, for Explain Freshness.
   * Kotlin: `currentInputsHash`. Without it only version 2 can be shown.
   */
  currentInputsHash?(producer: Producer, version: number): Promise<string>;
  /**
   * {@link FingerprintService.inputsHashMatches} with its reason (`matches`, `version`, `supported`,
   * `recordedByAnotherEnvironment`). `FingerprintServiceDetails.check` of workstream C1.
   */
  check?(producer: Producer, fingerprint: Fingerprint): Promise<FingerprintCheck>;
  /** The environment identity of `producer` as this window resolves it now. `FingerprintServiceDetails.environmentIdentityFor` of C1. */
  environmentIdentityFor?(producer: Producer): Promise<EnvironmentIdentity>;
}

/** The current environment identity of `producer`, or `undefined` when the service cannot say. */
export async function currentEnvironmentIdentity(
  service: FingerprintService,
  producer: Producer,
): Promise<EnvironmentIdentity | undefined> {
  const capable = service as Capable;
  try {
    return capable.environmentIdentityFor
      ? await capable.environmentIdentityFor(producer)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The fingerprint service of a workspace: the one registered as `FingerprintDetailsKey` (C1's service, which is
 * also the port's instance) or, where only the port is registered (a test double), the port.
 */
export function fingerprintServiceOf(workspace: AcadusWorkspace): FingerprintService {
  return workspace.tryGet(FingerprintDetailsKey) ?? workspace.get(FingerprintServiceKey);
}

/** `check` of the service when it has it. */
export function checkFingerprint(
  service: FingerprintService,
  producer: Producer,
  fingerprint: Fingerprint,
): Promise<FingerprintCheck> | undefined {
  const capable = service as Capable;
  return capable.check ? capable.check(producer, fingerprint) : undefined;
}

type Capable = FingerprintService & FingerprintCapabilities;

/** The fingerprint versions this build can check when the service does not say. */
export const DEFAULT_SUPPORTED_FINGERPRINT_VERSIONS: readonly number[] = [1, 2];

/** The version new fingerprints record. Kotlin: `FingerprintService.VERSION`. */
export const CURRENT_FINGERPRINT_VERSION = 2;

export function runInPass<T>(service: FingerprintService, work: () => Promise<T>): Promise<T> {
  const capable = service as Capable;
  return capable.inPass ? capable.inPass(work) : work();
}

export function supportsFingerprintVersion(service: FingerprintService, version: number): boolean {
  const capable = service as Capable;
  return capable.supports
    ? capable.supports(version)
    : DEFAULT_SUPPORTED_FINGERPRINT_VERSIONS.includes(version);
}

/** The current inputs hash under `version`'s rules, or `undefined` when the service cannot say. */
export async function currentInputsHashFor(
  service: FingerprintService,
  producer: Producer,
  version: number,
): Promise<string | undefined> {
  const capable = service as Capable;
  if (capable.currentInputsHash) return capable.currentInputsHash(producer, version);
  if (version === CURRENT_FINGERPRINT_VERSION) return service.inputsHash(producer);
  return undefined;
}

export type { Fingerprint, FingerprintCheck };
