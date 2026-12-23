import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { tikzEngineAt } from '../../src';
import { useTempProjects } from '../../src/testing/vitest';

const temp = useTempProjects();

// An engine that never returns from some pictures, as a loop that nothing bounds would.
const ENGINE = `
export class TikzSession {
  async update(input) {
    if (input.source.includes('forever')) for (;;);
    if (input.source.includes('broken')) throw new Error('no such picture');
    return { source: input.source };
  }
}
`;

async function engine(limitMs: number) {
  const project = await temp.create(undefined, { files: { 'engine.mjs': ENGINE } });
  return await tikzEngineAt(path.join(project.dir, 'engine.mjs'), limitMs).load();
}

describe('the time limit of the diagram engine', () => {
  it('ends a picture that does not finish in an error and goes on', async () => {
    const { TikzSession } = await engine(1500);
    let beats = 0;
    const heartbeat = setInterval(() => beats++, 50);
    await expect(new TikzSession().update({ source: 'forever' })).rejects.toThrow(
      'did not finish this picture within 1.5 s',
    );
    clearInterval(heartbeat);
    // This thread stayed free the whole time, so it could answer and take a signal.
    expect(beats).toBeGreaterThan(10);
    await expect(new TikzSession().update({ source: 'fine' })).resolves.toEqual({
      source: 'fine',
    });
  });

  it('passes on what the engine throws', async () => {
    const { TikzSession } = await engine(5000);
    await expect(new TikzSession().update({ source: 'broken' })).rejects.toThrow('no such picture');
  });
});
