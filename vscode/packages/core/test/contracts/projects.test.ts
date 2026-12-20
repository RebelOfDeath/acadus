import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createWorkspaceResolver,
  ProjectResolutionError,
  resolveWorkspace,
  ToolError,
} from '../../src/contracts';
import { createTestWorkspace } from '../../src/testing';

const abs = (p: string) => path.resolve(p);

function open(...roots: string[]) {
  return roots.map((root) => createTestWorkspace({ root: abs(root) }).workspace);
}

describe('resolveWorkspace', () => {
  it('uses the only open project without a projectPath', () => {
    const [a] = open('/w/a');
    expect(resolveWorkspace([a!])).toBe(a);
  });

  it('fails clearly when no project is open', () => {
    expect(() => resolveWorkspace([])).toThrow(/No Acadus project is open/);
  });

  it('ignores disposed workspaces', () => {
    const [a, b] = open('/w/a', '/w/b');
    a!.dispose();
    expect(resolveWorkspace([a!, b!])).toBe(b);
  });

  it('asks for projectPath when several are open and the editor does not decide', () => {
    const workspaces = open('/w/a', '/w/b');
    expect(() => resolveWorkspace(workspaces)).toThrow(
      `Several Acadus projects are open: a (${abs('/w/a')}), b (${abs('/w/b')}). Pass projectPath.`,
    );
    expect(() => resolveWorkspace(workspaces, { activeFilePath: abs('/elsewhere/x.tex') })).toThrow(
      /Pass projectPath/,
    );
  });

  it('chooses the folder of the active editor when several are open', () => {
    const [a, b] = open('/w/a', '/w/b');
    expect(resolveWorkspace([a!, b!], { activeFilePath: abs('/w/b/paper/main.tex') })).toBe(b);
  });

  it('takes a projectPath that names the folder or anything inside it', () => {
    const [a, b] = open('/w/a', '/w/b');
    expect(resolveWorkspace([a!, b!], { projectPath: abs('/w/b') })).toBe(b);
    expect(resolveWorkspace([a!, b!], { projectPath: abs('/w/a/deep/inside/f.py') })).toBe(a);
  });

  it('lets projectPath win over the active editor', () => {
    const [a, b] = open('/w/a', '/w/b');
    expect(
      resolveWorkspace([a!, b!], { projectPath: abs('/w/a'), activeFilePath: abs('/w/b/x.tex') }),
    ).toBe(a);
  });

  it('prefers the innermost folder for nested workspace folders', () => {
    const [outer, inner] = open('/w/outer', '/w/outer/inner');
    expect(resolveWorkspace([outer!, inner!], { projectPath: abs('/w/outer/inner/f.txt') })).toBe(
      inner,
    );
    expect(resolveWorkspace([outer!, inner!], { projectPath: abs('/w/outer/other.txt') })).toBe(
      outer,
    );
  });

  it('does not match a sibling folder with the same prefix', () => {
    const [a] = open('/w/proj');
    expect(() => resolveWorkspace([a!], { projectPath: abs('/w/proj2/x') })).toThrow(
      /No open Acadus project contains/,
    );
  });

  it('reports a path outside every project and lists the open ones', () => {
    const workspaces = open('/w/a', '/w/b');
    expect(() => resolveWorkspace(workspaces, { projectPath: abs('/other/place') })).toThrow(
      new RegExp(
        `No open Acadus project contains .*Open projects: a \\(${abs('/w/a').replace(/[\\/]/g, '.')}`,
      ),
    );
  });

  it('refuses a relative projectPath', () => {
    const workspaces = open('/w/a');
    expect(() => resolveWorkspace(workspaces, { projectPath: 'a/b' })).toThrow(
      /must be an absolute path/,
    );
  });

  it('treats a blank projectPath as not given', () => {
    const [a] = open('/w/a');
    expect(resolveWorkspace([a!], { projectPath: '  ' })).toBe(a);
  });

  it('handles unicode and spaces in project paths', () => {
    const [a, b] = open('/w/项目 один', '/w/b');
    expect(resolveWorkspace([a!, b!], { projectPath: abs('/w/项目 один/f.tex') })).toBe(a);
  });

  it('throws a ToolError so a tool call reports it as a normal error result', () => {
    try {
      resolveWorkspace([]);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ProjectResolutionError);
      expect(error).toBeInstanceOf(ToolError);
      expect((error as Error).name).toBe('ProjectResolutionError');
    }
  });
});

describe('createWorkspaceResolver', () => {
  it('reads the workspaces and the active file at call time', () => {
    const [a, b] = open('/w/a', '/w/b');
    let active = undefined as string | undefined;
    let current = [a!];
    const resolver = createWorkspaceResolver(
      () => current,
      () => active,
    );
    expect(resolver.resolve()).toBe(a);
    current = [a!, b!];
    expect(() => resolver.resolve()).toThrow(/Several/);
    active = abs('/w/b/main.tex');
    expect(resolver.resolve()).toBe(b);
    expect(resolver.resolve(abs('/w/a'))).toBe(a);
    expect(resolver.list()).toHaveLength(2);
  });
});
