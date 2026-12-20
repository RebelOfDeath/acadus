import type { AcadusWorkspace, Disposable } from '@acadus/core';
import type { ViewsHost } from './host';

/**
 * Records the Get Started progress that the events tell: a first propagation, and a first PDF state change (the
 * Kotlin panel set `onboardingCompiled` on any `pdfStateChanged`). It watches every tracked workspace, whether
 * or not the Overview is showing. The approval flag is set by whoever applies the first rewrite.
 */
export class OnboardingTracker implements Disposable {
  private readonly watching = new Map<AcadusWorkspace, Disposable[]>();
  private readonly subscription: Disposable;

  constructor(private readonly host: ViewsHost) {
    this.sync();
    this.subscription = host.workspaces.onDidChange(() => this.sync());
  }

  private sync(): void {
    const current = new Set(this.host.workspaces.list());
    for (const [workspace, subscriptions] of this.watching) {
      if (current.has(workspace)) continue;
      for (const subscription of subscriptions) subscription.dispose();
      this.watching.delete(workspace);
    }
    for (const workspace of current) {
      if (this.watching.has(workspace)) continue;
      const { events, state } = workspace.platform;
      const record = (key: 'acadus.onboarding.propagated' | 'acadus.onboarding.compiled') => () => {
        if (!state.get(key)) void state.update(key, true);
      };
      this.watching.set(workspace, [
        events.on('propagationCompleted', record('acadus.onboarding.propagated')),
        events.on('pdfStateChanged', record('acadus.onboarding.compiled')),
      ]);
    }
  }

  dispose(): void {
    this.subscription.dispose();
    for (const subscriptions of this.watching.values()) {
      for (const subscription of subscriptions) subscription.dispose();
    }
    this.watching.clear();
  }
}
