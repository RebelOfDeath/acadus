import type { ServiceRegistration } from '../contracts/workspace';
import { ProvenanceGraphServiceKey } from '../contracts/services';
import {
  GraphProblemAnnouncementsKey,
  ProvenanceGraphServiceImpl,
} from './ProvenanceGraphServiceImpl';

/** Registers the provenance graph (workstream C2). One instance answers both keys. */
export const registerGraphServices: ServiceRegistration = (registry) => {
  registry.register(
    ProvenanceGraphServiceKey,
    (workspace) => new ProvenanceGraphServiceImpl(workspace),
  );
  registry.register(
    GraphProblemAnnouncementsKey,
    (workspace) => workspace.get(ProvenanceGraphServiceKey) as ProvenanceGraphServiceImpl,
  );
};
