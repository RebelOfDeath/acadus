// Makes a temp copy of the iris example with stand-in producers; prints its path.
//   node setup.mjs [--git]
import { cp, mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
const src = '/Users/roham.koohestani/Desktop/JetBrains/acadus/acadus-plugin/examples/iris-classification';
const dir = path.join(await mkdtemp(path.join(os.tmpdir(), 'acadus-mcp-audit-')), 'iris project');
await cp(src, dir, { recursive: true });
const eda = `import json, os
os.makedirs("results", exist_ok=True)
with open("results/eda_summary.json", "w") as f:
    json.dump({"n_samples": 150, "count_setosa": 50, "count_versicolor": 50, "count_virginica": 50, "petal_length_mean": 3.758, "petal_length_std": 1.765, "sepal_width_mean": 3.057, "sepal_width_std": 0.436, "petal_corr": 0.963}, f)
`;
const train = `import json, os
os.makedirs("results", exist_ok=True)
with open("results/metrics.json", "w") as f:
    json.dump({"accuracy": 0.9333, "f1_macro": 0.9331, "precision_macro": 0.9402, "recall_macro": 0.9333, "best_hidden_size": 16, "best_learning_rate": 0.01, "best_alpha": 0.001, "n_train": 105, "n_test": 45, "n_features": 4, "n_classes": 3, "n_configs_searched": 27, "max_epochs": 200}, f)
`;
await writeFile(path.join(dir, 'scripts', 'eda.py'), eda);
await writeFile(path.join(dir, 'scripts', 'train.py'), train);
await mkdir(path.join(dir, '.vscode'), { recursive: true });
await writeFile(path.join(dir, '.vscode', 'settings.json'), JSON.stringify({ 'acadus.runner.kind': 'built-in', 'acadus.latex.pdfSync': 'off' }));
if (process.argv.includes('--git')) {
  const g = (...a) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.test', ...a], { cwd: dir, stdio: 'ignore' });
  g('init', '-q', '-b', 'main'); g('add', '-A'); g('commit', '-q', '-m', 'start');
}
console.log(dir);
