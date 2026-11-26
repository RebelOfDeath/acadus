import * as vscode from 'vscode';
import type { ReviewRequest, ReviewResult } from '@acadus/core';
import type { ReviewCommand, ReviewLayout } from '@acadus/webview-ui/review';
import type { PanelLog } from './panelEnvironment';
import { ReviewPanel, REVIEW_VIEW_TYPE } from './ReviewPanel';

/** The part of the extension context that the review editor uses. */
export interface ReviewContext {
  extensionUri: vscode.Uri;
  subscriptions: { dispose(): unknown }[];
  /** Remembers the layout (side by side or inline) across sessions. Optional. */
  globalState?: vscode.Memento;
  /** Where the panels log. The shell passes its `Acadus` channel. */
  log?: PanelLog;
}

export interface ReviewOptions {
  /** Show the files for reading: no accept controls, no result. Used to look at a diff without applying it. */
  readOnly?: boolean;
  viewColumn?: vscode.ViewColumn;
}

/** The review editor, as `Prompts.review` and the read-only diff of the implementation review use it. */
export interface ReviewService {
  /**
   * Open the review editor for `request` and resolve with the result when the user applies, or with
   * `undefined` when the user discards or closes the tab. Nothing is written; the caller writes the contents.
   */
  review(request: ReviewRequest, options?: ReviewOptions): Promise<ReviewResult | undefined>;
  /** The review the user is looking at, for tests and commands. */
  readonly active: ReviewPanel | undefined;
  /** Every open review. */
  readonly open: readonly ReviewPanel[];
}

const LAYOUT_KEY = 'acadus.review.layout';

/** Command ids the review editor registers. They act on the review editor that is in front. */
export const REVIEW_COMMANDS = {
  apply: 'acadus.review.apply',
  discard: 'acadus.review.discard',
  nextHunk: 'acadus.review.nextHunk',
  previousHunk: 'acadus.review.previousHunk',
  acceptHunk: 'acadus.review.acceptHunk',
  rejectHunk: 'acadus.review.rejectHunk',
  toggleLayout: 'acadus.review.toggleLayout',
} as const;

/**
 * Registers the review editor's commands and returns the service that opens it. The shell calls this once
 * and wires `ReviewService.review` into its `Prompts`. Contributions (title bar buttons, keybindings) are in
 * `contributions/review.json`.
 */
export function registerReview(context: ReviewContext): ReviewService {
  const panels: ReviewPanel[] = [];
  let front: ReviewPanel | undefined;

  const frontPanel = (): ReviewPanel | undefined => {
    if (front && panels.includes(front)) return front;
    return panels.find((panel) => panel.active) ?? panels[panels.length - 1];
  };

  const storedLayout = (): ReviewLayout => {
    const value = context.globalState?.get<string>(LAYOUT_KEY);
    return value === 'inline' ? 'inline' : 'side-by-side';
  };

  const service: ReviewService = {
    review(request, options = {}) {
      const panel = new ReviewPanel(request, {
        extensionUri: context.extensionUri,
        readOnly: options.readOnly === true,
        layout: storedLayout(),
        ...(context.log ? { log: context.log } : {}),
        onLayout: (layout) => {
          void context.globalState?.update(LAYOUT_KEY, layout);
        },
        ...(options.viewColumn !== undefined ? { viewColumn: options.viewColumn } : {}),
      });
      panels.push(panel);
      front = panel;
      panel.onDidChangeViewState(() => {
        if (panel.active) front = panel;
      });
      void panel.result.then(() => {
        const at = panels.indexOf(panel);
        if (at >= 0) panels.splice(at, 1);
        if (front === panel) front = undefined;
      });
      return panel.result;
    },
    get active() {
      return frontPanel();
    },
    get open() {
      return panels;
    },
  };

  const forward = (id: string, command: ReviewCommand): vscode.Disposable =>
    vscode.commands.registerCommand(id, () => frontPanel()?.controller.command(command));

  context.subscriptions.push(
    vscode.commands.registerCommand(REVIEW_COMMANDS.apply, () => frontPanel()?.controller.apply()),
    vscode.commands.registerCommand(REVIEW_COMMANDS.discard, () =>
      frontPanel()?.controller.discard(),
    ),
    forward(REVIEW_COMMANDS.nextHunk, 'nextHunk'),
    forward(REVIEW_COMMANDS.previousHunk, 'previousHunk'),
    forward(REVIEW_COMMANDS.acceptHunk, 'acceptHunk'),
    forward(REVIEW_COMMANDS.rejectHunk, 'rejectHunk'),
    forward(REVIEW_COMMANDS.toggleLayout, 'toggleLayout'),
    {
      dispose: () => {
        for (const panel of [...panels]) panel.dispose();
      },
    },
  );

  return service;
}

export { REVIEW_VIEW_TYPE };
