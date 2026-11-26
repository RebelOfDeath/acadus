import type { ServiceRegistration } from '../../../src/contracts';
import { createExpRegistration, pollPolicy, type PollPolicy } from '../../../src/exp';
import { registerGitServices } from '../../../src/git';
import { registerRecordServices } from '../../../src/records';
import { registerRunFormatServices } from '../../../src/runformat';

/** The policy of the plugin's tests (`FakeExpTestCase`): fast polls, three failures in a row end a watch. */
export const FAST_POLICY: PollPolicy = pollPolicy({
  initialMs: 10,
  maxMs: 20,
  maxConsecutiveFailures: 3,
  cancelGraceMs: 2_000,
});

/** The services the acadus-exp code reads: records, git, fingerprints, and the acadus-exp services with a fast policy. */
export function expRegistrations(policy: PollPolicy = FAST_POLICY): ServiceRegistration[] {
  return [
    registerRecordServices,
    registerGitServices,
    registerRunFormatServices,
    createExpRegistration({ pollPolicy: policy }),
  ];
}
