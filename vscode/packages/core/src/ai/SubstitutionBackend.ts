import type { RewriteBackend, RewriteOutcome } from './RewriteBackend';
import { replaceFirst } from './RewriteReplyValidator';

/** No-op backend: replaces the old value with the new value verbatim. Always available. Kotlin: `SubstitutionBackend`. */
export class SubstitutionBackend implements RewriteBackend {
  isAvailable(): Promise<boolean> {
    return Promise.resolve(true);
  }

  propose(request: {
    maskedSentence: string;
    oldValue: string;
    newValue: string;
  }): Promise<RewriteOutcome> {
    return Promise.resolve({
      kind: 'proposed',
      sentence: replaceFirst(request.maskedSentence, request.oldValue, request.newValue),
    });
  }
}
