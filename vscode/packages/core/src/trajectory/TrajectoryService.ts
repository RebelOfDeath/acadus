import { type Operation, serviceKey } from '../contracts';
import type { Trajectory } from './TrajectoryModel';

/** A refusal with a message for the person or the agent. Kotlin: `TrajectoryException`. */
export class TrajectoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TrajectoryError';
  }
}

/**
 * The trajectory of one idea: acadus-kb's `ideation trajectory` joined with the project's files (see
 * `joinTrajectory`). Needs neither side: without a usable knowledge base the project's side is shown with a
 * note, and an idea the project has never seen shows acadus-kb's side alone. Kotlin: `TrajectoryService`.
 */
export interface TrajectoryService {
  load(ideaId: string, operation?: Operation): Promise<Trajectory>;
  /**
   * The idea a file of the project is about, or `undefined`: a plan (`.acadus/plans/<id>.md`), an
   * implementation record (`.acadus/implementations/<id>.json`), or an experiment file
   * (`.acadus/experiments/<id>.yaml` with one `tests` entry; the first when several). `file` is absolute or
   * project-relative.
   */
  ideaOfFile(file: string): Promise<string | undefined>;
}

export const TrajectoryServiceKey = serviceKey<TrajectoryService>('acadus.trajectory');
