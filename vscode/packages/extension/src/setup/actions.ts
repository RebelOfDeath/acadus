import type { FeatureState, SetupFeature, VsCodeAction } from '@acadus/core';

/**
 * The one action a feature offers in this state: open it when it is in use, get what is missing when a command
 * can, else start it. `undefined` when only the person can help, for example with a `.bib` file.
 */
export function featureAction(
  feature: SetupFeature,
  state: FeatureState,
): VsCodeAction | undefined {
  switch (state.kind) {
    case 'in_use':
      return feature.vscode.open ?? feature.vscode.start;
    case 'ready':
      return feature.vscode.start;
    case 'needs':
      return state.need.startFixes === true ? feature.vscode.start : state.need.fix?.vscode;
  }
}
