import { describe, expect, it } from 'vitest';
import { EVENT_KIND_LABELS, EVENT_KINDS, type Trajectory } from '@acadus/core';
import { KIND_LABELS, KIND_ORDER } from '@acadus/webview-ui/trajectory/model';
import { commandTarget, toolbarArguments } from '../../../src/kb/arguments';
import {
  IMPLEMENTATION_COMMAND_IDS,
  KB_COMMAND_IDS,
  KB_OWN_COMMAND_IDS,
} from '../../../src/kb/commandIds';
import { isFrameOrigin, kbTabHtml } from '../../../src/kb/page';
import {
  failureState,
  forwardedHost,
  frameUrl,
  tabKey,
  tabTitle,
  themeOfKind,
} from '../../../src/kb/tabModel';
import { panelTitle, trajectoryState } from '../../../src/kb/trajectory/state';
import { COMMANDS } from '../../../src/contributes/commands';

describe('the title and key of a knowledge base tab (KB-34)', () => {
  it('is Knowledge Base: <name>, or Knowledge Base when the name is not known', () => {
    expect(tabTitle('hall')).toBe('Knowledge Base: hall');
    expect(tabTitle(undefined)).toBe('Knowledge Base');
    expect(tabTitle('  ')).toBe('Knowledge Base');
  });

  it('keys the local tab by folder and a hosted one by address, so a subscription opens once', () => {
    const hall = { server: 'https://kb.example.org/', slug: 'hall', name: 'hall' };
    expect(tabKey('/a', undefined)).toBe('local:/a');
    expect(tabKey('/b', undefined)).toBe('local:/b');
    expect(tabKey('/a', hall)).toBe(tabKey('/b', { ...hall, server: 'https://kb.example.org' }));
    expect(tabKey('/a', hall)).toBe('hosted:https://kb.example.org/kb/hall');
  });
});

describe('the theme of the page (KB-35)', () => {
  it('maps light and high contrast light to light, dark and high contrast to dark', () => {
    expect([1, 2, 3, 4].map(themeOfKind)).toEqual(['light', 'dark', 'dark', 'light']);
  });
});

describe('the address of the page', () => {
  it('puts the forwarded base in front of the proxy path, theme and route', () => {
    expect(
      frameUrl(
        'https://fwd-1.app.github.dev/',
        'http://127.0.0.1:5000/tok/?acadus-theme=dark#/paper/x',
        'http://127.0.0.1:5000',
      ),
    ).toBe('https://fwd-1.app.github.dev/tok/?acadus-theme=dark#/paper/x');
    expect(
      frameUrl('http://127.0.0.1:5000', 'http://127.0.0.1:5000/t/#/', 'http://127.0.0.1:5000'),
    ).toBe('http://127.0.0.1:5000/t/#/');
  });

  it('names a forwarded host for the proxy to accept, and none for the machine itself', () => {
    expect(forwardedHost('http://127.0.0.1:5000')).toBeUndefined();
    expect(forwardedHost('http://localhost:5000/')).toBeUndefined();
    expect(forwardedHost('http://[::1]:5000')).toBeUndefined();
    expect(forwardedHost('https://Fwd-1.App.GitHub.dev')).toBe('fwd-1.app.github.dev');
    expect(forwardedHost('not a url')).toBeUndefined();
  });
});

describe('the policy of the page (KB-35)', () => {
  const options = {
    cspSource: 'vscode-webview://abc',
    nonce: 'N0nce',
    scriptUri: 'vscode-webview://abc/kbtab.js',
    styleUri: 'vscode-webview://abc/kbtab.css',
    title: 'Knowledge Base',
  };

  it('allows no frame while starting, and exactly the origin of the proxy afterwards', () => {
    expect(kbTabHtml({ ...options, frameOrigin: undefined })).toContain("frame-src 'none'");
    const html = kbTabHtml({ ...options, frameOrigin: 'http://127.0.0.1:5000' });
    expect(html).toContain('frame-src http://127.0.0.1:5000"');
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("script-src 'nonce-N0nce'");
    expect(html).not.toContain('unsafe-inline');
  });

  it('refuses a frame origin that could add to the policy', () => {
    for (const origin of [
      'http://x; script-src *',
      'javascript:alert(1)',
      "http://x 'unsafe-eval'",
      '*',
    ]) {
      expect(isFrameOrigin(origin)).toBe(false);
      expect(() => kbTabHtml({ ...options, frameOrigin: origin })).toThrow();
    }
    expect(isFrameOrigin('https://forward-1234.app.github.dev')).toBe(true);
    expect(isFrameOrigin('http://[::1]:5000')).toBe(true);
  });
});

describe('the failure screens (KB-34)', () => {
  it('says did not start for a local knowledge base and did not open for a hosted one, with a Retry first', () => {
    expect(failureState('boom', { hosted: false })).toMatchObject({
      title: 'The knowledge base did not start',
      message: 'boom',
    });
    expect(failureState('boom', { hosted: true }).title).toBe('The knowledge base did not open');
    expect(failureState('boom', { hosted: false }).actions[0]?.id).toBe('retry');
  });

  it('offers the install command when acadus-kb is missing', () => {
    expect(
      failureState('acadus-kb is not installed.', { hosted: false, toolMissing: true }).actions.map(
        (a) => a.id,
      ),
    ).toEqual(['copyInstall', 'openSettings', 'retry']);
  });

  it('offers a sign-in when the server rejects the token, when there is none, or when it cannot read the slug', () => {
    const rejected = failureState(
      'https://kb.example.org rejected the access token: it may have expired.',
      {
        hosted: true,
      },
    );
    expect(rejected.title).toBe('The server rejected the access token');
    expect(rejected.actions.map((a) => a.id)).toEqual(['signIn', 'retry']);
    expect(failureState('You are not signed in to https://x.', { hosted: true }).title).toBe(
      'You are not signed in',
    );
    expect(
      failureState("Your token cannot read 'hall' on https://x.", { hosted: true }).actions[0]?.id,
    ).toBe('signIn');
    // A local knowledge base never offers a server sign-in.
    expect(
      failureState('rejected the access token', { hosted: false }).actions.map((a) => a.id),
    ).toEqual(['retry', 'openSettings']);
  });
});

describe('what a command is asked to act on', () => {
  const uri = (fsPath: string) => ({ scheme: 'file', fsPath });

  it('reads an idea id and a plan id typed by a caller', () => {
    expect(commandTarget('idea-trust-probe-l5hip2').ideaId).toBe('idea-trust-probe-l5hip2');
    expect(commandTarget('plan-trust-probe-m4n8r1').planId).toBe('plan-trust-probe-m4n8r1');
    expect(commandTarget('something else')).toMatchObject({ ideaId: undefined, planId: undefined });
    expect(commandTarget(undefined).uris).toEqual([]);
  });

  it('reads the object a CodeLens or the tab passes, and refuses ids of another shape', () => {
    expect(
      commandTarget({ workspace: '/p', planId: 'plan-a-abc123', ideaId: 'idea-a-abcdef' }),
    ).toMatchObject({ root: '/p', planId: 'plan-a-abc123', ideaId: 'idea-a-abcdef' });
    expect(commandTarget({ ideaId: 'not an idea', planId: '../../etc' })).toMatchObject({
      ideaId: undefined,
      planId: undefined,
    });
    expect(commandTarget({ workspace: 42 }).root).toBeUndefined();
  });

  it('reads the clicked file and the selection of the explorer, each file once', () => {
    const a = uri('/p/a.pdf');
    const b = uri('/p/b.bib');
    const target = commandTarget(a, [[a, b]]);
    expect(target.uri).toBe(a);
    expect(target.uris.map((u) => u.fsPath)).toEqual(['/p/a.pdf', '/p/b.bib']);
    expect(commandTarget({ resourceUri: a }).uri).toBe(a);
  });

  it('gives the buttons of the tab the folder they belong to', () => {
    expect(toolbarArguments('acadus.knowledgeBase.sync', [], '/p')).toEqual([{ workspace: '/p' }]);
    expect(toolbarArguments('acadus.trajectory.show', ['idea-a-abcdef'], '/p')).toEqual([
      { workspace: '/p', ideaId: 'idea-a-abcdef' },
    ]);
    expect(toolbarArguments('acadus.implementation.planFromIdea', [undefined], '/p')).toEqual([
      { workspace: '/p' },
    ]);
    expect(toolbarArguments('acadus.openDocs', ['knowledge-base'], '/p')).toEqual([
      'knowledge-base',
    ]);
  });
});

describe('the handler ids of this workstream', () => {
  it('are declared by the shell, except those of kb.json', () => {
    const declared = new Set(COMMANDS.map((c) => c.id));
    for (const id of [...KB_COMMAND_IDS, ...IMPLEMENTATION_COMMAND_IDS]) {
      expect(declared.has(id), id).toBe(true);
    }
    for (const id of KB_OWN_COMMAND_IDS) expect(declared.has(id), id).toBe(false);
  });

  it('match the tables of handlers exactly', async () => {
    const { KB_HANDLERS } = await import('../../../src/kb/handlers');
    const { IMPLEMENTATION_HANDLERS } = await import('../../../src/implementation/handlers');
    expect(Object.keys(KB_HANDLERS).sort()).toEqual(
      [...KB_COMMAND_IDS, ...KB_OWN_COMMAND_IDS].sort(),
    );
    expect(Object.keys(IMPLEMENTATION_HANDLERS).sort()).toEqual(
      [...IMPLEMENTATION_COMMAND_IDS].sort(),
    );
  });
});

describe('the trajectory page and the core', () => {
  it('uses the same kinds, order and words as the core', () => {
    expect([...KIND_ORDER]).toEqual([...EVENT_KINDS]);
    expect(KIND_LABELS).toEqual(EVENT_KIND_LABELS);
  });

  it('titles the panel without idea- and cuts it at 28 characters', () => {
    expect(panelTitle('idea-depth-helps-j2mxzq')).toBe('Trajectory: depth-helps-j2mxzq');
    expect(panelTitle(`idea-${'x'.repeat(60)}`)).toBe(`Trajectory: ${'x'.repeat(28)}`);
  });

  it('sends the labels of the targets and never the targets themselves', () => {
    const trajectory: Trajectory = {
      ideaId: 'idea-a-abcdef',
      title: 'A',
      status: 'active',
      currentVersion: 2,
      notes: ['n'],
      events: [
        {
          at: 1,
          atText: '1970',
          kind: 'plan',
          title: 'Plan',
          detail: 'd',
          version: 1,
          sides: ['project'],
          id: 'p',
          targets: [
            { type: 'project-file', path: '.acadus/plans/p.md', label: 'Plan file' },
            { type: 'kb-route', route: 'x', label: 'Page' },
          ],
          sortAt: 1,
          inKb: false,
          inProject: true,
        },
      ],
    };
    const state = trajectoryState(trajectory, '/project');
    expect(state.workspace).toBe('/project');
    expect(state.events[0]?.targets).toEqual(['Plan file', 'Page']);
    expect(JSON.stringify(state)).not.toContain('.acadus/plans');
    expect(state.events[0]?.index).toBe(0);
  });
});
