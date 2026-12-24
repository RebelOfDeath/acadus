import type { WithCommon } from '../../protocol';

/** A link in the Overview: a label and the command it runs. */
export interface OverviewLink {
  readonly label: string;
  readonly command: string;
  readonly args?: readonly unknown[];
}

/**
 * One row of the feature list. Kotlin: `OverviewPanel.feature`. The VS Code Overview shows the title, the
 * short `status` and the links, and keeps the longer `description` for the tooltip and screen readers.
 */
export interface OverviewFeature {
  readonly id: string;
  /** A codicon name. */
  readonly icon: string;
  readonly title: string;
  readonly description: string;
  /** A few words on the feature's state in this project, such as `Not connected`. */
  readonly status?: string;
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

/** A feature of the shared list that is not in use here, with the one action it offers. */
export interface AvailableFeature {
  readonly id: string;
  /** A codicon name. */
  readonly icon: string;
  readonly title: string;
  readonly summary: string;
  /** `Ready` or `Needs acadus-kb`. */
  readonly status: string;
  /** Missing when only the person can add what it needs. */
  readonly link?: OverviewLink;
  readonly topic: string;
}

export type OverviewState =
  | {
      /** The first screen: no Acadus project here yet. */
      readonly kind: 'start';
      /** Whether a folder is open. Without one every feature waits for it. */
      readonly folderOpen: boolean;
      /** `What do you want to do?` */
      readonly question: string;
      readonly hint: string;
      /** The answers to the question. */
      readonly jobs: readonly AvailableFeature[];
      /** What this folder already uses, for example a knowledge base. */
      readonly inUse: readonly OverviewFeature[];
      readonly alsoAvailable: string;
      readonly available: readonly AvailableFeature[];
    }
  | {
      readonly kind: 'project';
      readonly name: string;
      /** `3 artifacts from 2 producers, used 5 times in the manuscript`. Missing when no manuscript is tracked. */
      readonly summary?: string;
      readonly status?: {
        readonly tone: StatusTone;
        readonly text: string;
        readonly link?: OverviewLink;
      };
      /** Shown as a warning line when the PDF does not match the propagated values. */
      readonly pdfOutOfDate: boolean;
      /** The Get Started checklist, or `undefined` when dismissed or complete. */
      readonly getStarted: { readonly steps: readonly GetStartedStep[] } | undefined;
      /** The features in use here. */
      readonly features: readonly OverviewFeature[];
      readonly alsoAvailable: string;
      readonly available: readonly AvailableFeature[];
    };

export type OverviewProtocol = WithCommon<{
  requests: {
    /** The Hide button of the Get Started checklist. */
    hideGetStarted: { params: void; result: void };
  };
  events: { state: OverviewState };
  notifications: Record<string, never>;
}>;
