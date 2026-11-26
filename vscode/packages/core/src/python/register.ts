import type { ServiceRegistration } from '../contracts/workspace';
import {
  PythonArtifactHeuristicsImpl,
  PythonArtifactHeuristicsKey,
} from './PythonArtifactHeuristics';

/** Registers the Python artifact detection (workstream C2). Nothing is loaded until it is used. */
export const registerPythonServices: ServiceRegistration = (registry) => {
  registry.register(
    PythonArtifactHeuristicsKey,
    (workspace) => new PythonArtifactHeuristicsImpl(workspace),
  );
};
