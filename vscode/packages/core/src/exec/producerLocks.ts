/**
 * One run of a producer at a time per project: two at once would read each other's half-written outputs. A process-wide
 * lock per key, taken in the order of the callers (a queue of promises). Two windows of one project cannot share it; the
 * exclusive claim of the run id (`RunRecordStore.claimRunId`) keeps their records apart. Kotlin: `producerLocks`.
 */
const tails = new Map<string, Promise<void>>();

/** Wait for the lock of `key` and take it. Call the returned function to release it, once. */
export async function acquireLock(key: string): Promise<() => void> {
  const previous = tails.get(key) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => mine);
  tails.set(key, tail);
  await previous;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    release();
    // Forget the key when nobody queued behind this holder, so the map does not grow with every project and producer.
    if (tails.get(key) === tail) tails.delete(key);
  };
}

/** The key of a producer in a project. */
export function producerLockKey(projectRoot: string, producerId: string): string {
  return `${projectRoot}\u0000${producerId}`;
}
