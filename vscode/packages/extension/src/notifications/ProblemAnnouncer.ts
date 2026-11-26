import type { ProjectProblem } from './texts';

function key(problem: ProjectProblem): string {
  return `${problem.path ?? ''}\u0000${problem.message}`;
}

/**
 * Decides whether a graph rebuild's problems are worth announcing (parity items XC-04, XC-05). It remembers
 * the set it last announced and announces again only when a problem that is not in that set appears; the
 * announcement still lists every current problem. A rebuild with no problems empties the memory, so the
 * same problem announced later is new again. One instance per workspace.
 */
export class ProblemAnnouncer {
  private announced = new Set<string>();

  /** True when `problems` holds one that was not announced before. Call once per rebuild. */
  shouldAnnounce(problems: readonly ProjectProblem[]): boolean {
    if (problems.length === 0) {
      this.announced = new Set();
      return false;
    }
    const current = problems.map(key);
    const fresh = current.some((k) => !this.announced.has(k));
    if (fresh) this.announced = new Set(current);
    return fresh;
  }
}
