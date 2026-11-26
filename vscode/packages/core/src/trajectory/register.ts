import type { ServiceRegistration } from '../contracts';
import { DiscussResultServiceKey } from './DiscussResult';
import { DiscussResultServiceImpl } from './DiscussResultServiceImpl';
import { TrajectoryServiceKey } from './TrajectoryService';
import { TrajectoryServiceImpl } from './TrajectoryServiceImpl';

/** Registers the trajectory and Discuss Result services of workstream C6. They use the knowledge base service. */
export const registerTrajectoryServices: ServiceRegistration = (registry) => {
  registry.register(TrajectoryServiceKey, (ws) => new TrajectoryServiceImpl(ws));
  registry.register(DiscussResultServiceKey, (ws) => new DiscussResultServiceImpl(ws));
};
