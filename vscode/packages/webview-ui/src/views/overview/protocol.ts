import type { WithCommon } from '../../protocol';

/** A link in the Overview: a label and the command it runs. */
export interface OverviewLink {
  readonly label: string;
  readonly command: string;
  readonly args?: readonly unknown[];
}

/** One block of "What Acadus does". Kotlin: `OverviewPanel.feature`. */
export interface OverviewFeature {
  readonly id: string;
  /** A codicon name. */
  readonly icon: string;
  readonly title: string;
  readonly description: string;
  readonly links: readonly OverviewLink[];
  /** The documentation topic of "Learn more", opened with `acadus.openDocs`. */
  readonly topic: string;
}

export interface GetStartedStep {
  readonly label: string;
  readonly done: boolean;
  readonly optional: boolean;
  readonly link?: OverviewLink;
}

export type StatusTone = 'error' | 'warning' | 'ok' | 'info';

export type OverviewState =
  | { readonly kind: 'notSetUp' }
  | {
      readonly kind: 'project';
      readonly name: string;
      /** `3 artifacts from 2 producers, used 5 times in the manuscript`. */
      readonly summary: string;
      readonly status: {
        readonly tone: StatusTone;
        readonly text: string;
        readonly link?: OverviewLink;
      };
      /** Shown as a warning line when the PDF does not match the propagated values. */
      readonly pdfOutOfDate: boolean;
      /** The Get Started checklist, or `undefined` when dismissed or complete. */
      readonly getStarted: { readonly steps: readonly GetStartedStep[] } | undefined;
      readonly features: readonly OverviewFeature[];
    };

export type OverviewProtocol = WithCommon<{
  requests: {
    /** The Hide button of the Get Started checklist. */
    hideGetStarted: { params: void; result: void };
  };
  events: { state: OverviewState };
  notifications: Record<string, never>;
}>;
