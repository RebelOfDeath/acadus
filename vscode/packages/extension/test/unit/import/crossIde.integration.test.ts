import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FileDocuments, NodeEnvironment, NodeFileSystem } from '@acadus/core';
import { createTestWorkspace, ScriptedPrompts } from '@acadus/core/testing';
import { IDEA_FILES } from '../../../src/import/plan';
import { planImport, runImport } from '../../../src/import/runImport';

/**
 * Cross-IDE check (workstream I2), the Import Settings from PyCharm path. Opt-in: reads the `.idea` files that
 * the PyCharm plugin's own classes left in the project that `scripts/crosside/run-kotlin.sh` made, named by
 * ACADUS_CROSSIDE_PROJECT; skipped when it is absent.
 *
 *   ACADUS_CROSSIDE_PROJECT=/tmp/crosside-out/project npm run test:tools -- crossIde
 *
 * Nothing is written under the project: the settings and state stores are in memory.
 */
const dir = process.env['ACADUS_CROSSIDE_PROJECT'];
const prepared =
  dir !== undefined && dir !== '' && existsSync(path.join(dir, '.idea', 'acadus.xml'))
    ? path.resolve(dir)
    : undefined;

function workspaceOver(root: string) {
  const fs = new NodeFileSystem();
  return createTestWorkspace({
    root,
    platform: {
      fs,
      documents: new FileDocuments(fs),
      env: new NodeEnvironment({ homeDir: path.join(root, '..', 'no-home') }),
    },
  });
}

/** Every `<option name value>` of a PyCharm settings file. */
async function options(file: string): Promise<Map<string, string>> {
  const text = await readFile(file, 'utf8');
  return new Map(
    [...text.matchAll(/<option name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]),
  );
}

describe.skipIf(prepared === undefined)(
  'Import Settings from PyCharm on a plugin-made project',
  () => {
    it('understands every option the plugin wrote: each is planned, unchanged or has no counterpart', async () => {
      const { workspace } = workspaceOver(prepared!);
      const { plan, readErrors } = await planImport(workspace);
      expect(readErrors).toEqual([]);
      expect(plan.problems).toEqual([]);
      expect(plan.filesFound).toEqual(['project', 'runner']);
      expect(plan.skipped.filter((s) => s.reason === 'invalid' || s.reason === 'unknown')).toEqual(
        [],
      );

      const project = await options(path.join(prepared!, IDEA_FILES.project.path));
      const runner = await options(path.join(prepared!, IDEA_FILES.runner.path));
      const accounted = new Set([
        ...plan.settings.map((s) => s.source.option),
        ...plan.state.map((s) => s.source.option),
        ...plan.skipped.map((s) => s.source.option),
      ]);
      expect([...project.keys(), ...runner.keys()].filter((o) => !accounted.has(o))).toEqual([]);
    });

    it('imports the values the plugin wrote into workspace settings and state', async () => {
      const { workspace, platform } = workspaceOver(prepared!);
      const project = await options(path.join(prepared!, IDEA_FILES.project.path));
      const prompts = new ScriptedPrompts().willConfirm(true).willNotify(undefined);
      const outcome = await runImport(workspace, prompts);
      expect(outcome.status).toBe('imported');
      expect(outcome.failures).toEqual([]);

      expect(platform.settings.inspect('acadus.runner.kind').workspace).toBe('built-in');
      expect(platform.settings.get('acadus.latex.rootDocument')).toBe(
        project.get('latexRootDocument'),
      );
      expect(platform.settings.get('acadus.overleaf.remoteUrl')).toBe(
        project.get('overleafRemoteUrl'),
      );
      expect(platform.state.get('acadus.overleaf.lastSyncedCommit')).toBe(
        project.get('overleafLastSyncedCommit'),
      );
      expect(platform.state.get('acadus.paperTemplate')).toBe(project.get('paperTemplate'));
      expect(platform.state.get('acadus.settingsImportOffered')).toBe(true);
    });

    it('plans the recorded Overleaf commit so that it is the head of the shadow clone', async () => {
      const { workspace } = workspaceOver(prepared!);
      const { plan } = await planImport(workspace);
      const commit = plan.state.find((s) => s.key === 'acadus.overleaf.lastSyncedCommit')?.value;
      const head = (
        await readFile(
          path.join(prepared!, '.acadus', 'overleaf-shadow', '.git', 'refs', 'heads', 'main'),
          'utf8',
        )
      ).trim();
      expect(commit).toBe(head);
    });
  },
);
