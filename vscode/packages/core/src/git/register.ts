import type { ServiceRegistration } from '../contracts/workspace';
import { GitHeadImpl, GitHeadKey } from './GitHead';
import { VcsProvenanceServiceImpl, VcsProvenanceServiceKey } from './VcsProvenanceService';

/** Registers the git reader and the commit and dirty flag of graph fingerprints. */
export const registerGitServices: ServiceRegistration = (registry) => {
  registry.register(
    GitHeadKey,
    (workspace) =>
      new GitHeadImpl({ process: workspace.platform.process, fs: workspace.platform.fs }),
  );
  registry.register(
    VcsProvenanceServiceKey,
    (workspace) => new VcsProvenanceServiceImpl(workspace),
  );
};
