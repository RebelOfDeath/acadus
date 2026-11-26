import { type AcadusWorkspace, ProvenanceGraphServiceKey, resolveSettings } from '@acadus/core';
import type { Notifications } from '../Notifications';

/**
 * The hint of parity item XC-14, shown after a project opens: the graph has a producer and a binding in a
 * `.tex` file, the generated values file does not exist, and the user has not dismissed the hint for this
 * project. Does nothing when no graph service is registered yet. Resolves `true` when it showed the hint.
 * The notification is not awaited here: the answer does not matter to the startup sequence.
 */
export async function maybeHintMissingValuesFile(
  workspace: AcadusWorkspace,
  notifications: Notifications,
): Promise<boolean> {
  const { state, settings, fs } = workspace.platform;
  if (state.get('acadus.dismissed.missingValuesFile')) return false;
  const graphService = workspace.tryGet(ProvenanceGraphServiceKey);
  if (!graphService) return false;
  const graph = graphService.graph();
  const hasBindingInTex = graph.bindings.some((binding) =>
    binding.manuscriptPath.toLowerCase().endsWith('.tex'),
  );
  if (graph.producers.length === 0 || !hasBindingInTex) return false;
  const valuesPath = resolveSettings((key) => settings.get(key)).generatedValuesPath;
  const stat = await fs.stat(workspace.resolve(valuesPath));
  if (stat !== undefined) return false;
  void notifications.missingValuesFile(valuesPath, state);
  return true;
}
