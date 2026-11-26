import * as assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import { getExtension, waitFor } from './util';

const run = promisify(execFile);

/** A folder with a manuscript, no PDF and the default sync mode: the PDF appears without a command. */
describe('Compile at startup when the PDF is missing', () => {
  it('compiles the root document in the background', async function () {
    this.timeout(120_000);
    try {
      await run('latexmk', ['-v']);
    } catch {
      return this.skip();
    }
    const extension = getExtension();
    await waitFor(() => extension.isActive, 30_000);
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder);
    const pdf = path.join(folder.uri.fsPath, 'main.pdf');
    let found = false;
    for (let i = 0; i < 400 && !found; i += 1) {
      found = await access(pdf).then(
        () => true,
        () => false,
      );
      if (!found) await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert.ok(found, 'main.pdf was written by the startup compile');
  });
});
