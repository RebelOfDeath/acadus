// Dev extension for the screenshot harness (run.mjs). It opens each review and form on the sample data,
// tells the harness when to take a picture, waits for the answer, and closes the panel.
import * as vscode from 'vscode';
import { appendFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { registerReview, type ReviewService } from '../../src/review/registerReview';
import { lineEndings, overleafConflicts } from './samples';

const dir = process.env['ACADUS_SHOT_DIR'] ?? '';
const only = (process.env['ACADUS_SHOT_ONLY'] ?? '').split(',').filter(Boolean);

function emit(event: Record<string, unknown>): void {
  if (dir) appendFileSync(path.join(dir, 'events.jsonl'), JSON.stringify(event) + '\n');
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Ask the harness for a picture of the window and wait until it has taken it. */
async function shot(name: string, settle = 1800): Promise<void> {
  await sleep(settle);
  emit({ kind: 'shot', name });
  const ack = path.join(dir, `ack-${name}`);
  for (let i = 0; i < 200 && !existsSync(ack); i++) await sleep(100);
}

interface Shot {
  name: string;
  run(context: Context): Promise<void>;
}

interface Context {
  review: ReviewService;
}

const shots: Shot[] = [
  {
    name: 'review-side-by-side',
    async run({ review }) {
      const result = review.review(overleafConflicts);
      await sleep(2000);
      const controller = review.active?.controller;
      controller?.command('acceptHunk');
      await shot('review-side-by-side');
      review.active?.controller.discard();
      await result;
    },
  },
  {
    name: 'review-inline',
    async run({ review }) {
      const result = review.review(overleafConflicts);
      await sleep(2000);
      review.active?.controller.command('toggleLayout');
      await sleep(300);
      review.active?.controller.command('nextHunk');
      review.active?.controller.command('acceptHunk');
      await shot('review-inline');
      review.active?.controller.discard();
      await result;
    },
  },
  {
    name: 'review-line-endings',
    async run({ review }) {
      const result = review.review(lineEndings);
      await shot('review-line-endings');
      review.active?.controller.discard();
      await result;
    },
  },
];

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  if (!dir) return;
  const review = registerReview(context);
  // Give the window a moment to settle, then hide the side bar and the panel.
  await sleep(2500);
  await vscode.commands.executeCommand('workbench.action.closeSidebar');
  await vscode.commands.executeCommand('workbench.action.closePanel');
  for (const item of shots) {
    if (only.length > 0 && !only.includes(item.name)) continue;
    try {
      await item.run({ review });
    } catch (error) {
      emit({ kind: 'error', name: item.name, message: String(error) });
    }
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  }
  emit({ kind: 'done' });
}
