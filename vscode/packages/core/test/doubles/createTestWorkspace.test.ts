import { describe, expect, it } from 'vitest';
import { serviceKey } from '../../src/contracts';
import { createTestWorkspace, fakeEnvironment } from '../../src/testing';

describe('createTestWorkspace', () => {
  it('wires every seam to a test double and creates the project folder', async () => {
    const { workspace, platform } = createTestWorkspace({
      files: { '/project/paper/main.tex': 'x' },
    });
    expect(workspace.platform).toBe(platform);
    expect(workspace.root).toBe('/project');
    expect(await platform.fs.readText('/project/paper/main.tex')).toBe('x');
    expect((await platform.fs.stat('/project'))?.type).toBe('directory');
    platform.events.emit('graphRebuilt');
    expect(platform.events.names).toEqual(['graphRebuilt']);
    expect(platform.settings.get('acadus.latex.engine')).toBe('latexmk');
  });

  it('registers services and lets a seam be replaced', () => {
    const Key = serviceKey<{ root: string }>('test.root');
    const { workspace, platform } = createTestWorkspace({
      root: '/other',
      registrations: [(r) => r.register(Key, (ws) => ({ root: ws.root }))],
    });
    expect(workspace.get(Key).root).toBe('/other');
    expect(platform.process).toBeDefined();
  });

  it('gives a stable fake environment that does not depend on the host', () => {
    const env = fakeEnvironment();
    expect(env.platform).toBe('linux');
    expect(env.homeDir).toBe('/home/tester');
    expect(env.cacheDir).toBe('/home/tester/.cache/acadus');
    expect(fakeEnvironment({ platform: 'darwin' }).cacheDir).toBe(
      '/home/tester/Library/Caches/Acadus',
    );
  });
});
