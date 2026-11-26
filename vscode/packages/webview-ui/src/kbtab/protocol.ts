import type { WithCommon } from '../protocol';

/** What a button of the failure screen does. The host runs it. */
export type KbFailureActionId = 'retry' | 'signIn' | 'copyInstall' | 'openSettings';

export interface KbFailureAction {
  readonly id: KbFailureActionId;
  readonly label: string;
}

/** The two themes acadus-kb's web UI knows. High-contrast themes map to the one of the same brightness. */
export type KbTheme = 'light' | 'dark';

/**
 * What the tab shows. `starting` is the first state, `ready` loads the knowledge base page in a frame, and
 * `failed` says what went wrong with the buttons that can fix it (parity items KB-34 and KB-35).
 */
export type KbTabState =
  | { readonly phase: 'starting'; readonly message: string }
  | {
      readonly phase: 'ready';
      /** The address of the page in the frame, with the route as the fragment. */
      readonly src: string;
      /** The origin of `src`: the only one the page talks to. */
      readonly origin: string;
      /** Changes when the page has to load again (the Reload button). */
      readonly generation: number;
      /** The name of the knowledge base, for the toolbar. */
      readonly name: string;
      readonly hosted: boolean;
    }
  | {
      readonly phase: 'failed';
      readonly title: string;
      readonly message: string;
      readonly actions: readonly KbFailureAction[];
    };

/** The buttons of the toolbar that the host handles itself. Sync, Plan from idea, Trajectory and Help are commands. */
export type KbToolbarId = 'reload' | 'openInBrowser';

export type KbTabProtocol = WithCommon<{
  requests: Record<string, never>;
  events: {
    state: KbTabState;
    theme: { theme: KbTheme };
    /** Move the open page to a route without loading it again. */
    route: { route: string };
  };
  notifications: {
    /** Where the page in the frame is now (the fragment of its address). */
    location: { hash: string };
    /** A link of the page that leaves the knowledge base. The host opens it in the system browser. */
    openExternal: { url: string };
    action: { id: KbFailureActionId };
    toolbar: { id: KbToolbarId };
  };
}>;
