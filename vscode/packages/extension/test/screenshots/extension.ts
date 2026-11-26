// Dev extension for the screenshot harness (run.mjs). It opens each review and form on the sample data,
// tells the harness when to take a picture, waits for the answer, and closes the panel.
import * as vscode from 'vscode';
import { appendFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { registerReview, type ReviewService } from '../../src/review/registerReview';
import { registerForms, type FormsService } from '../../src/forms/registerForms';
import { addedFirst, feedbackDrafts, lineEndings, overleafConflicts, skills } from './samples';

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
  forms: FormsService;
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
  {
    name: 'review-added-file',
    async run({ review }) {
      const result = review.review(addedFirst);
      await shot('review-added-file');
      review.active?.controller.discard();
      await result;
    },
  },
  ...formShots(),
];

/** Close the form that is open, as the Cancel button does. */
function closeForm(forms: FormsService): void {
  forms.open[0]?.controller.cancel();
}

function formShots(): Shot[] {
  return [
    {
      name: 'form-initialize',
      async run({ forms }) {
        const result = forms.initialize({
          folderName: 'iris-paper',
          initial: { createExampleProducer: true, initGit: true },
          preview: {
            entries: async (o) => [
              '.acadus/',
              '.acadus/manifest.yaml',
              '.acadus/acadus.conf',
              'data/',
              'scripts/',
              'results/',
              'figures/',
              `${o.manuscriptRoot}/main.tex`,
              `${o.manuscriptRoot}/acadus.sty`,
              ...(o.paperTemplate === 'plain'
                ? []
                : [`${o.manuscriptRoot}/${o.paperTemplate}.cls`]),
              'CLAUDE.md (appended)',
              '.claude/skills/acadus/SKILL.md',
              '.gitignore (appended)',
              ...(o.createExampleProducer ? ['scripts/example.py'] : []),
              ...(o.appendRequirements ? ['requirements.txt (appended)'] : []),
            ],
            exists: async (p) =>
              ['CLAUDE.md', 'scripts', '.gitignore', 'data', 'results', 'figures'].includes(p),
          },
        });
        await shot('form-initialize', 2200);
        closeForm(forms);
        await result;
      },
    },
    {
      name: 'form-register-producer',
      async run({ forms }) {
        const result = forms.registerProducer({
          scriptPath: 'scripts/train.py',
          candidates: [
            { suggestedId: 'fig_loss', kind: 'figure', path: 'figures/loss.png' },
            { suggestedId: 'm', kind: 'value', path: 'results/m.json' },
            { suggestedId: 'confusion', kind: 'figure', path: 'figures/confusion.pdf' },
          ],
        });
        await shot('form-register-producer');
        closeForm(forms);
        await result;
      },
    },
    {
      name: 'form-declare-artifact',
      async run({ forms }) {
        const result = forms.declareArtifact({
          scriptPath: 'scripts/train.py',
          candidate: { suggestedId: 'm', kind: 'value', path: 'results/m.json' },
        });
        await shot('form-declare-artifact');
        closeForm(forms);
        await result;
      },
    },
    {
      name: 'form-explain-freshness',
      async run({ forms }) {
        const result = forms.explainFreshness({
          content: {
            producerId: 'train',
            text: 'accuracy: Input changed\nfig_loss: Input changed\n\nInputs hash CHANGED (fingerprint version 2)\n  Recorded: sha256:5f2b9c0e41d7a…\n  Current:  sha256:a81c07be3399d…',
            inputs: [
              { path: 'data/iris.csv', hash: 'sha256:0f3a9d51c2b84…' },
              { path: 'scripts/train.py', hash: 'sha256:c91e7a20b6f53…' },
              { path: 'data/holdout.csv', hash: 'missing…' },
            ],
          },
        });
        await shot('form-explain-freshness');
        closeForm(forms);
        await result;
      },
    },
    {
      name: 'form-skill-registry',
      async run({ forms }) {
        const result = forms.skillRegistry({
          registry: {
            list: async () => skills,
            install: async () => true,
            uninstall: async () => true,
          },
        });
        await shot('form-skill-registry');
        closeForm(forms);
        await result;
      },
    },
    {
      name: 'form-record-result',
      async run({ forms }) {
        const result = forms.recordResult({
          experimentId: 'calibration-sweep',
          idea: 'idea-trust-calibration-probe-k3x9q2@2',
          finished: 8,
          planned: 8,
          outcomes: ['supports', 'contradicts', 'mixed', 'inconclusive'],
        });
        await shot('form-record-result');
        closeForm(forms);
        await result;
      },
    },
    {
      name: 'form-feedback',
      async run({ forms }) {
        const result = forms.feedback({ drafts: feedbackDrafts });
        await shot('form-feedback');
        closeForm(forms);
        await result;
      },
    },
  ];
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  if (!dir) return;
  const review = registerReview(context);
  const forms = registerForms(context);
  // Give the window a moment to settle, then hide the side bar and the panel.
  await sleep(2500);
  await vscode.commands.executeCommand('workbench.action.closeSidebar');
  await vscode.commands.executeCommand('workbench.action.closePanel');
  for (const item of shots) {
    if (only.length > 0 && !only.includes(item.name)) continue;
    try {
      await item.run({ review, forms });
    } catch (error) {
      emit({ kind: 'error', name: item.name, message: String(error) });
    }
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  }
  emit({ kind: 'done' });
}
