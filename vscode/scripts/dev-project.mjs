// Copies the tiny fixture project to .vscode-test/dev-project so the extension can be tried with F5
// on a project it may change, without touching the fixture.
import { cp, rm } from 'node:fs/promises';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '..');
const source = path.join(repoRoot, 'packages', 'test-fixtures', 'fixtures', 'tiny-project');
const target = path.join(repoRoot, '.vscode-test', 'dev-project');

await rm(target, { recursive: true, force: true });
await cp(source, target, { recursive: true, verbatimSymlinks: true });
console.log(`Copied the tiny project to ${target}`);
