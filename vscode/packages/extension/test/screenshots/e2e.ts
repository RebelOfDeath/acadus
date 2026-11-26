// Dev extension for forms-e2e.mjs: opens each form on sample data, tells the driver, and reports the values the
// form returned, so the driver can check that every control it changed in the webview reached the result.
import * as vscode from 'vscode';
import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { registerForms } from '../../src/forms/registerForms';
import { chooseMigrationTarget } from '../../src/forms/templateFlow';
import { DEFAULT_TEMPLATES } from '../../src/forms/templates';
import { DiffContentProvider, VsCodeWindowPort } from '../../src/platform/VsCodeWindowPort';
import { EditorPrompts } from '../../src/platform/EditorPrompts';
import { feedbackDrafts } from './samples';

const dir = process.env['ACADUS_SHOT_DIR'] ?? '';
const emit = (event: Record<string, unknown>): void => {
  if (dir) appendFileSync(path.join(dir, 'events.jsonl'), JSON.stringify(event) + '\n');
};
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  if (!dir) return;
  const forms = registerForms(context);
  await sleep(2500);
  await vscode.commands.executeCommand('workbench.action.closeSidebar');
  const run = async (name: string, open: () => Promise<unknown>): Promise<void> => {
    emit({ kind: 'opened', name });
    const value = await open();
    emit({ kind: 'result', name, value: value ?? null });
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  };
  try {
    await run('initialize', () =>
      forms.initialize({
        folderName: 'e2e',
        preview: { entries: async () => ['.acadus/'], exists: async () => false },
      }),
    );
    await run('registerProducer', () =>
      forms.registerProducer({
        scriptPath: 'scripts/train.py',
        candidates: [
          { suggestedId: 'fig_loss', kind: 'figure', path: 'figures/loss.png' },
          { suggestedId: 'm', kind: 'value', path: 'results/m.json' },
          { suggestedId: 'confusion', kind: 'figure', path: 'figures/confusion.pdf' },
        ],
      }),
    );
    await run('declareArtifact', () =>
      forms.declareArtifact({
        scriptPath: 'scripts/train.py',
        candidate: { suggestedId: 'm', kind: 'value', path: 'results/m.json' },
      }),
    );
    await run('recordResult', () =>
      forms.recordResult({
        experimentId: 'sweep',
        idea: '',
        finished: 2,
        planned: 2,
        outcomes: ['supports', 'contradicts', 'mixed', 'inconclusive'],
      }),
    );
    await run('feedback', () => forms.feedback({ drafts: feedbackDrafts }));
    const prompts = new EditorPrompts(
      new VsCodeWindowPort(new DiffContentProvider(), {
        info: () => {},
        warn: () => {},
        error: () => {},
        // The port only logs.
      } as never),
    );
    await run('changeTemplate', () =>
      chooseMigrationTarget({
        prompts,
        templates: DEFAULT_TEMPLATES,
        currentId: 'plain',
        uncommittedChanges: undefined,
      }),
    );
  } catch (error) {
    emit({ kind: 'error', message: String(error) });
  }
  emit({ kind: 'done' });
}
