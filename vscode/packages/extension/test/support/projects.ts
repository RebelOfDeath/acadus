import { access, mkdir, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { createTempProject, type TempProject } from '@acadus/core/testing';

export const exec = promisify(execFile);

/** The repository root: the closest folder above `start` whose package.json declares the workspaces. */
function findRepoRoot(start: string): string {
  let dir = start;
  for (;;) {
    if (
      existsSync(path.join(dir, 'packages', 'extension', 'package.json')) &&
      existsSync(path.join(dir, 'package.json'))
    ) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error(`No repository root above ${start}`);
    dir = parent;
  }
}

export const repoRoot = findRepoRoot(__dirname);
export const fixturesRoot = path.join(repoRoot, 'packages', 'test-fixtures', 'fixtures');

/** The project path has spaces and unicode on purpose. */
export const hostile = { hostileName: true } as const;

/** The checkout of the Kotlin plugin, which holds the example projects. `ACADUS_PLUGIN_PATH` overrides the search. */
export async function pluginCheckout(): Promise<string | undefined> {
  const candidates = [
    process.env['ACADUS_PLUGIN_PATH'],
    path.resolve(repoRoot, '..', 'acadus-plugin'),
    path.resolve(repoRoot, '..', '..', '..', 'acadus-plugin'),
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      await access(
        path.join(candidate, 'examples', 'iris-classification', '.acadus', 'manifest.yaml'),
      );
      return candidate;
    } catch {
      // try the next one
    }
  }
  return undefined;
}

/** Python scripts that stand in for the example's producers: the same outputs, no numpy or matplotlib. */
export const FAKE_EDA = `import json, os
os.makedirs("results", exist_ok=True)
with open("results/eda_summary.json", "w") as f:
    json.dump({"n_samples": 150, "count_setosa": 50, "count_versicolor": 50, "count_virginica": 50,
               "petal_length_mean": 3.758, "petal_length_std": 1.765, "sepal_width_mean": 3.057,
               "sepal_width_std": 0.436, "petal_corr": 0.963}, f)
`;
export const FAKE_TRAIN = `import json, os
os.makedirs("results", exist_ok=True)
with open("results/metrics.json", "w") as f:
    json.dump({"accuracy": 0.9333, "f1_macro": 0.9331, "precision_macro": 0.9402, "recall_macro": 0.9333,
               "best_hidden_size": 16, "best_learning_rate": 0.01, "best_alpha": 0.001, "n_train": 105,
               "n_test": 45, "n_features": 4, "n_classes": 3, "n_configs_searched": 27, "max_epochs": 200}, f)
`;

/**
 * A project whose manuscript already has a PDF, so the compile that Acadus runs at startup when the PDF is
 * missing does not start in suites that are about something else.
 */
export async function withPdf(project: TempProject): Promise<TempProject> {
  await writeFile(project.resolve('main.pdf'), '%PDF-1.4\n');
  return project;
}

/**
 * The iris example of the plugin with stand-ins for its producers and the built-in runner, or `undefined`
 * when there is no plugin checkout. The suites of the features that need a project with real artifacts
 * (iris, editor, mcp) open it.
 */
export async function irisProject(): Promise<TempProject | undefined> {
  const plugin = await pluginCheckout();
  if (!plugin) return undefined;
  const project = await createTempProject(
    path.join(plugin, 'examples', 'iris-classification'),
    hostile,
  );
  await writeFile(project.resolve('scripts', 'eda.py'), FAKE_EDA);
  await writeFile(project.resolve('scripts', 'train.py'), FAKE_TRAIN);
  await mkdir(project.resolve('.vscode'), { recursive: true });
  await writeFile(
    project.resolve('.vscode', 'settings.json'),
    JSON.stringify({ 'acadus.runner.kind': 'built-in', 'acadus.latex.pdfSync': 'off' }),
  );
  return project;
}
