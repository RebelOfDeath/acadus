import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  arsConfigured,
  computeContextKeys,
  type FolderFacts,
  manuscriptRootPath,
} from '../../../src/workspaces/projectContext';

const base: FolderFacts = {
  root: path.resolve('/work/project'),
  hasAcadusDir: true,
  hasManifest: true,
  citationsMode: 'claude-cli',
  citationsClaudeExecutable: 'claude',
  citationsCheckoutPath: '',
  overleafRemoteUrl: '',
  runner: 'acadus-exp',
  manuscriptRoot: 'paper/',
};

describe('arsConfigured', () => {
  it('needs a program in claude-cli mode and a checkout in local-scripts mode, and is off for off', () => {
    expect(arsConfigured(base)).toBe(true);
    expect(arsConfigured({ ...base, citationsClaudeExecutable: '  ' })).toBe(false);
    expect(arsConfigured({ ...base, citationsMode: 'local-scripts' })).toBe(false);
    expect(
      arsConfigured({ ...base, citationsMode: 'local-scripts', citationsCheckoutPath: '/ars' }),
    ).toBe(true);
    expect(arsConfigured({ ...base, citationsMode: 'off' })).toBe(false);
  });
});

describe('manuscriptRootPath', () => {
  it('resolves the folder under the project, trimming slashes in both styles', () => {
    expect(manuscriptRootPath({ root: base.root, manuscriptRoot: 'paper/' })).toBe(
      path.join(base.root, 'paper'),
    );
    expect(manuscriptRootPath({ root: base.root, manuscriptRoot: '/text//' })).toBe(
      path.join(base.root, 'text'),
    );
    expect(manuscriptRootPath({ root: base.root, manuscriptRoot: 'a\\b\\' })).toBe(
      path.resolve(base.root, 'a\\b'),
    );
    expect(manuscriptRootPath({ root: base.root, manuscriptRoot: '  ' })).toBe(
      path.join(base.root, 'paper'),
    );
  });
});

describe('computeContextKeys', () => {
  it('is all false for no folders', () => {
    expect(computeContextKeys([])).toEqual({
      'acadus.hasManifest': false,
      'acadus.hasAcadusDir': false,
      'acadus.arsConfigured': false,
      'acadus.overleafConnected': false,
      'acadus.runnerIsExp': false,
      'acadus.manuscriptRootPaths': [],
    });
  });

  it('sets the keys for a folder with a manifest', () => {
    expect(
      computeContextKeys([{ ...base, overleafRemoteUrl: 'https://git.overleaf.com/x' }]),
    ).toEqual({
      'acadus.hasManifest': true,
      'acadus.hasAcadusDir': true,
      'acadus.arsConfigured': true,
      'acadus.overleafConnected': true,
      'acadus.runnerIsExp': true,
      'acadus.manuscriptRootPaths': [path.join(base.root, 'paper')],
    });
  });

  it('counts a bare .acadus folder for hasAcadusDir but not for the manifest-gated keys', () => {
    const keys = computeContextKeys([{ ...base, hasManifest: false, overleafRemoteUrl: 'x' }]);
    expect(keys['acadus.hasAcadusDir']).toBe(true);
    expect(keys['acadus.hasManifest']).toBe(false);
    expect(keys['acadus.overleafConnected']).toBe(false);
    expect(keys['acadus.manuscriptRootPaths']).toEqual([]);
  });

  it('is true when it holds for any folder of a multi-root window, and lists every manuscript root', () => {
    const other = {
      ...base,
      root: path.resolve('/work/other'),
      runner: 'built-in' as const,
      manuscriptRoot: 'text',
    };
    const keys = computeContextKeys([{ ...base, runner: 'built-in' }, other]);
    expect(keys['acadus.runnerIsExp']).toBe(false);
    expect(computeContextKeys([base, other])['acadus.runnerIsExp']).toBe(true);
    expect(keys['acadus.manuscriptRootPaths']).toEqual([
      path.join(base.root, 'paper'),
      path.join(other.root, 'text'),
    ]);
  });
});
