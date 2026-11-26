import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MANIFEST_PATH } from '@acadus/core';

interface ExtensionManifest {
  name: string;
  publisher: string;
  displayName: string;
  main: string;
  activationEvents?: string[];
  engines: { vscode: string };
  contributes?: {
    commands?: { command: string; title: string; category?: string }[];
    [key: string]: unknown;
  };
  devDependencies?: Record<string, string>;
  dependencies?: Record<string, string>;
}

const extensionDir = path.resolve(import.meta.dirname, '..', '..');

async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(path.join(extensionDir, file), 'utf8')) as T;
}

const manifest = await readJson<ExtensionManifest>('package.json');

/**
 * `vscode.lm.registerMcpServerDefinitionProvider` and `McpHttpServerDefinition` first appear in the
 * VS Code 1.101 API (checked in @types/vscode 1.101.0; 1.100.0 has neither). Inlay hints are older.
 */
const MINIMUM_VSCODE = '1.101.0';

describe('extension package.json', () => {
  it('has the identity the marketplace listing needs', () => {
    expect(manifest.publisher).toBe('JetBrains-Research');
    expect(manifest.name).toBe('acadus');
    expect(manifest.displayName).toBe('Acadus');
    expect(manifest.main).toBe('./dist/extension.js');
  });

  describe('activation events', () => {
    it('are limited to the manifest check; commands activate through their contribution', () => {
      expect(manifest.activationEvents).toEqual([`workspaceContains:${MANIFEST_PATH}`]);
    });

    it('never use a startup or catch-all event', () => {
      const forbidden = ['*', 'onStartupFinished', 'onLanguage', 'onFileSystem', 'onView', 'onUri'];
      for (const event of manifest.activationEvents ?? []) {
        expect(
          forbidden.some((prefix) => event === prefix || event.startsWith(`${prefix}:`)),
          event,
        ).toBe(false);
      }
    });

    it('allow only workspaceContains on the manifest and onCommand for acadus commands', () => {
      for (const event of manifest.activationEvents ?? []) {
        const allowed =
          event === `workspaceContains:${MANIFEST_PATH}` ||
          /^onCommand:acadus\.[A-Za-z]+$/.test(event);
        expect(allowed, `activation event ${event}`).toBe(true);
      }
    });

    it('rely on the implicit onCommand events, which need an engine of 1.74 or newer', () => {
      expect(MINIMUM_VSCODE.split('.').map(Number)[1]).toBeGreaterThanOrEqual(74);
    });
  });

  describe('commands', () => {
    it('are all under the acadus. prefix and have the Acadus category', () => {
      const commands = manifest.contributes?.commands ?? [];
      expect(commands.length).toBeGreaterThan(0);
      for (const command of commands) {
        expect(command.command).toMatch(/^acadus\.[A-Za-z]+$/);
        expect(command.category).toBe('Acadus');
      }
    });

    it('include acadus.showVersion', () => {
      expect(manifest.contributes?.commands?.map((c) => c.command)).toContain('acadus.showVersion');
    });
  });

  describe('minimum VS Code version', () => {
    it(`is ^${MINIMUM_VSCODE}`, () => {
      expect(manifest.engines.vscode).toBe(`^${MINIMUM_VSCODE}`);
    });

    it('matches the @types/vscode version, which vsce requires to be no newer than the engine', () => {
      expect(manifest.devDependencies?.['@types/vscode']).toBe(MINIMUM_VSCODE);
    });
  });

  it('has no runtime dependencies, since the bundle inlines everything', () => {
    expect(manifest.dependencies ?? {}).toEqual({});
  });
});
