import { describe, expect, it } from 'vitest';
import { afterInitialize } from '../../../src/forms/afterInitialize';

function host(options: { exists?: boolean; failing?: string } = {}) {
  const calls: string[] = [];
  return {
    calls,
    host: {
      exists: (file: string) => {
        calls.push(`exists ${file}`);
        return Promise.resolve(options.exists ?? true);
      },
      show: (file: string) => {
        calls.push(`show ${file}`);
        return Promise.resolve();
      },
      run: (command: string) => {
        calls.push(`run ${command}`);
        return command === options.failing
          ? Promise.reject(new Error('no such command'))
          : Promise.resolve();
      },
    },
  };
}

describe('afterInitialize (ACT-01)', () => {
  it('opens the manuscript, then the PDF preview beside it, then compiles', async () => {
    const { calls, host: fake } = host();
    await afterInitialize(fake, '/p/paper/main.tex');
    expect(calls).toEqual([
      'exists /p/paper/main.tex',
      'show /p/paper/main.tex',
      'run acadus.openPdfPreview',
      'run acadus.compile',
    ]);
  });

  it('still compiles when the preview cannot open', async () => {
    const { calls, host: fake } = host({ failing: 'acadus.openPdfPreview' });
    await afterInitialize(fake, '/p/paper/main.tex');
    expect(calls.at(-1)).toBe('run acadus.compile');
  });

  it('opens no preview when there is no manuscript file, and still compiles', async () => {
    const { calls, host: fake } = host({ exists: false });
    await afterInitialize(fake, '/p/paper/main.tex');
    expect(calls).toEqual(['exists /p/paper/main.tex', 'run acadus.compile']);
  });
});
