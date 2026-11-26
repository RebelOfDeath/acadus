import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AgentJob, JsonObject } from '../../src';
import {
  ImplementationError,
  osUserName,
  planFromReply,
  planPath,
  renderPlan,
} from '../../src/implementation';
import { useTempProjects } from '../../src/testing/vitest';
import { IDEA_ID, KB_ID, PLAN_ID, createHarness } from './harness';

const temp = useTempProjects();

const planJson = JSON.stringify({
  title: 'Trust calibration probe',
  brief: 'Build a probe that compares calibration with and without uncertainty.',
  approach: '1. Add scripts/probe.py.\n2. Declare the producer.',
  acceptance_criteria: ['The probe writes out/m.json'],
  smoke: { producer: 'Probe', params: { n: '5' } },
  out_of_scope: ['Changing the manuscript'],
});

async function refused(block: () => Promise<unknown>): Promise<ImplementationError> {
  try {
    await block();
  } catch (error) {
    if (error instanceof ImplementationError) return error;
    throw error;
  }
  throw new Error('expected an ImplementationError');
}

const idea = {
  id: IDEA_ID,
  type: 'hypothesis',
  title: 'Trust probe',
  statement: 's',
  status: 'active',
  version: 2,
  kbId: KB_ID,
  grounding: [],
  trajectory: [],
};

describe('plan from idea', () => {
  it('writes a draft from the idea', async () => {
    const h = await createHarness(temp);
    h.agents.reply(planJson);
    const plan = await h.plans.planFromIdea(IDEA_ID);

    expect(plan.status).toBe('draft');
    expect(plan.id).toMatch(/^plan-trust-calibration-probe-[a-z0-9]{6}$/);
    expect(plan.idea).toEqual({ idea: IDEA_ID, version: 2, kb: KB_ID });
    expect(plan.smoke).toEqual({ producer: 'probe', target: null, params: { n: '5' } });
    expect(plan.acceptanceCriteria[0]).toBe(
      `Producer \`probe\` is declared in \`.acadus/manifest.yaml\` with \`tests: ${IDEA_ID}@2\`.`,
    );
    expect(plan.acceptanceCriteria[1]).toBe(
      'The smoke run of `probe` (configuration below) finishes successfully through the selected runner.',
    );
    expect(plan.acceptanceCriteria).toContain('The probe writes out/m.json');
    expect(plan.approvedAt).toBeNull();
    expect(plan.approvedBy).toBeNull();
    expect(plan.createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    expect(await h.plans.load(plan.id)).toEqual(plan);
    expect(await h.platform.fs.readText(path.join(h.base, planPath(plan.id)))).toBe(
      renderPlan(plan),
    );

    const job = h.agents.submitted[0]!;
    expect(job.role).toBe('plan');
    expect(job.kind).toBe('completion');
    expect(job.promptTemplate).toEqual({ id: 'plan', version: 1 });
    expect(job.prompt).toContain('Developers calibrate trust better');
    expect(job.prompt).toContain('showing uncertainty improved calibration');
    expect(job.prompt).toContain('Second statement');
    expect(job.prompt).toContain('- existing: script scripts/existing.py, outputs e');
    expect(job.prompt).not.toContain('{{');
    expect(h.platform.events.names).toContain('implementationChanged');
  });

  it('the plan job is read-only completion with a schema and a ten minute limit', async () => {
    const h = await createHarness(temp);
    h.agents.reply(planJson);
    await h.plans.planFromIdea(IDEA_ID);
    const job: AgentJob = h.agents.submitted[0]!;
    expect(job.permissions?.profile).toBe('read-only');
    expect(job.kind).toBe('completion');
    expect(job.limits?.timeoutMs).toBe(600_000);
    expect(job.output?.type).toBe('json-schema');
    expect(job.output?.type === 'json-schema' && JSON.parse(job.output.schema)).toMatchObject({
      required: ['title', 'brief', 'approach', 'acceptance_criteria', 'smoke', 'out_of_scope'],
    });
    expect(job.workspace).toBeUndefined();
  });

  it('puts the grounding, the trajectory and the fallbacks in the prompt', async () => {
    const h = await createHarness(temp);
    h.agents.reply(planJson);
    await h.plans.planFromIdea(IDEA_ID);
    const prompt = h.agents.submitted[0]!.prompt;
    expect(prompt).toContain(
      '- lovelace2024trust-5nqmw5#c3 (supports): "showing uncertainty improved calibration"',
    );
    expect(prompt).toContain('- 2026-10-01T10:00:00Z version First statement');
    expect(prompt).toContain('- Python: 1');
  });

  it('says there is no grounding and no events when the idea has none', async () => {
    const h = await createHarness(temp);
    h.kb.trajectory = { events: [] };
    h.kb.run = (args) => {
      h.kb.calls.push([...args]);
      if (args[1] === 'show') {
        return Promise.resolve({
          ok: true,
          json: {
            status: 'success',
            frontmatter: { type: 't', statement: 'x', status: '', version: 1 },
          },
          failureMessage: '',
        });
      }
      return Promise.resolve({ ok: true, json: { events: [] }, failureMessage: '' });
    };
    h.agents.reply(planJson);
    await h.plans.planFromIdea(IDEA_ID);
    const prompt = h.agents.submitted[0]!.prompt;
    expect(prompt).toContain('- No grounding yet.');
    expect(prompt).toContain('- No events.');
    expect(prompt).toMatch(/unknown/);
  });

  it('needs the idea to exist', async () => {
    const h = await createHarness(temp);
    h.agents.reply(planJson);
    const e = await refused(() => h.plans.planFromIdea('idea-missing-abcdef'));
    expect(e.message).toBe(
      'Idea idea-missing-abcdef was not found in the knowledge base: no idea idea-missing-abcdef',
    );
    expect(h.agents.submitted).toEqual([]);
  });

  it('asks for a name when none is given', async () => {
    const h = await createHarness(temp);
    const e = await refused(() => h.plans.planFromIdea('   '));
    expect(e.message).toBe('Name the idea (an id like idea-trust-calibration-probe-k3x9q2).');
  });

  it('without a usable knowledge base gives the knowledge base text and runs no job', async () => {
    const h = await createHarness(temp);
    h.kb.problem = 'The installed acadus-kb 1.1.0 has no `ideation` command.';
    const e = await refused(() => h.plans.planFromIdea(IDEA_ID));
    expect(e.message).toBe('The installed acadus-kb 1.1.0 has no `ideation` command.');
    expect(h.agents.submitted).toEqual([]);
  });

  it('reports an unavailable engine and writes no plan', async () => {
    const h = await createHarness(temp);
    h.agents.behavior = () => ({
      status: 'failed',
      text: '',
      error: 'The agent engine "x" is not available: not logged in',
      engineUnavailable: true,
    });
    const e = await refused(() => h.plans.planFromIdea(IDEA_ID));
    expect(e.message).toBe(
      'The plan job failed: The agent engine "x" is not available: not logged in',
    );
    expect(await h.plans.list()).toEqual([]);
  });

  it('names the status in words and says when no plan came back', async () => {
    const h = await createHarness(temp);
    h.agents.behavior = () => ({ status: 'timed_out', text: '' });
    expect((await refused(() => h.plans.planFromIdea(IDEA_ID))).message).toBe(
      'The plan job timed out: no plan came back',
    );
    h.agents.behavior = () => ({ status: 'invalid_output', text: 'x', error: 'not JSON' });
    expect((await refused(() => h.plans.planFromIdea(IDEA_ID))).message).toBe(
      'The plan job invalid output: not JSON',
    );
  });

  it('refuses a reply that is not a plan', async () => {
    const h = await createHarness(temp);
    h.agents.reply('{"title":"x"}');
    await refused(() => h.plans.planFromIdea(IDEA_ID));
    h.agents.reply(
      '{"title":"x","brief":"b","approach":"a","acceptance_criteria":[],"smoke":{"producer":"  "},"out_of_scope":[]}',
    );
    const e = await refused(() => h.plans.planFromIdea(IDEA_ID));
    expect(e.message).toBe('The plan job named no producer to run as the smoke test.');
    h.agents.reply('[]');
    await refused(() => h.plans.planFromIdea(IDEA_ID));
    expect(await h.plans.list()).toEqual([]);
  });

  it('a reply that is not an object (a parsed array) is refused', async () => {
    const h = await createHarness(temp);
    h.agents.behavior = () => ({ status: 'succeeded', text: '[1]', parsed: [1] });
    const e = await refused(() => h.plans.planFromIdea(IDEA_ID));
    expect(e.message).toBe('The plan job succeeded: no plan came back');
  });

  describe('reading the reply loosely', () => {
    const base: JsonObject = {
      title: 'T',
      brief: 'B',
      approach: 'A',
      acceptance_criteria: [],
      smoke: { producer: 'p' },
      out_of_scope: [],
    };
    const at = '2026-10-31T09:00:00Z';

    it('an approach given as a list becomes a numbered list', () => {
      const p = planFromReply(
        { ...base, approach: ['first', '  second  ', '', 3, null] },
        idea,
        at,
      );
      expect(p.approach).toBe('1. first\n2. second\n3. 3');
    });

    it('a null target is none, a blank target is none, a text target is kept', () => {
      expect(
        planFromReply({ ...base, smoke: { producer: 'p', target: null } }, idea, at).smoke.target,
      ).toBeNull();
      expect(
        planFromReply({ ...base, smoke: { producer: 'p', target: '  ' } }, idea, at).smoke.target,
      ).toBeNull();
      expect(
        planFromReply({ ...base, smoke: { producer: 'p', target: ' box ' } }, idea, at).smoke
          .target,
      ).toBe('box');
    });

    it('params as an empty list or null is none; values become text', () => {
      expect(
        planFromReply({ ...base, smoke: { producer: 'p', params: [] } }, idea, at).smoke.params,
      ).toEqual({});
      expect(
        planFromReply({ ...base, smoke: { producer: 'p', params: null } }, idea, at).smoke.params,
      ).toEqual({});
      expect(
        planFromReply(
          {
            ...base,
            smoke: { producer: 'p', params: { n: 5, f: 0.5, b: true, s: 'x', o: { a: 1 } } },
          },
          idea,
          at,
        ).smoke.params,
      ).toEqual({ n: '5', f: '0.5', b: 'true', s: 'x', o: '{"a":1}' });
    });

    it('the producer id is lower-cased with runs of other characters turned into underscores', () => {
      const id = (producer: string) =>
        planFromReply({ ...base, smoke: { producer } }, idea, at).smoke.producer;
      expect(id('Probe Run!')).toBe('probe_run');
      expect(id('  --My.Script--  ')).toBe('my_script');
      expect(id('a_b')).toBe('a_b');
      expect(id('Größe')).toBe('gr_e');
    });

    it('a producer with nothing usable in it is refused', () => {
      for (const producer of ['', '  ', '---', '!!!']) {
        expect(() => planFromReply({ ...base, smoke: { producer } }, idea, at)).toThrow(
          ImplementationError,
        );
      }
      expect(() => planFromReply({ ...base, smoke: undefined as never }, idea, at)).toThrow(
        ImplementationError,
      );
    });

    it('the title falls back to the idea title, then to the idea id', () => {
      expect(planFromReply({ ...base, title: '  ' }, idea, at).title).toBe('Trust probe');
      expect(
        planFromReply({ ...base, title: undefined as never }, { ...idea, title: '  ' }, at).title,
      ).toBe(IDEA_ID);
    });

    it('the plan lists its two generated criteria first and keeps the model ones', () => {
      const p = planFromReply({ ...base, acceptance_criteria: ['  one ', '', 'two', 5] }, idea, at);
      expect(p.acceptanceCriteria).toHaveLength(5);
      expect(p.acceptanceCriteria.slice(2)).toEqual(['one', 'two', '5']);
    });

    it('missing text fields read as empty', () => {
      const p = planFromReply({ smoke: { producer: 'p' } }, idea, at);
      expect(p.brief).toBe('');
      expect(p.approach).toBe('');
      expect(p.outOfScope).toEqual([]);
    });
  });
});

describe('plans on disk', () => {
  it('approve records who and when', async () => {
    const h = await createHarness(temp);
    h.agents.reply(planJson);
    const draft = await h.plans.planFromIdea(IDEA_ID);
    const approved = await h.plans.approve(draft.id, 'Roham');
    expect(approved.status).toBe('approved');
    expect(approved.approvedBy).toBe('Roham');
    expect(approved.approvedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    expect(await h.plans.load(draft.id)).toEqual(approved);
    // Approving again keeps the first approval.
    expect(await h.plans.approve(draft.id, 'Someone else')).toEqual(approved);
  });

  it("approve keeps the person's edits in the file", async () => {
    const h = await createHarness(temp);
    h.agents.reply(planJson);
    const draft = await h.plans.planFromIdea(IDEA_ID);
    const file = path.join(h.base, planPath(draft.id));
    const text = (await h.platform.fs.readText(file)).replace(
      '## Out of scope',
      '## Out of scope\n\n- Added by hand',
    );
    await writeFile(file, text);
    const approved = await h.plans.approve(draft.id, 'Roham');
    expect(approved.outOfScope).toContain('Added by hand');
  });

  it('a blank approver name falls back to the user of the machine, then to unknown', async () => {
    const h = await createHarness(temp);
    const draft = {
      ...(await h.approvedPlan({ commit: false })),
      status: 'draft' as const,
      approvedAt: null,
      approvedBy: null,
    };
    await h.plans.write(draft);
    const approved = await h.plans.approve(draft.id, '   ');
    expect(approved.approvedBy).toBe(osUserName() ?? 'unknown');
  });

  it('approve refuses an implemented plan, an abandoned one and an empty brief', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan({ commit: false });
    await h.plans.write({ ...plan, status: 'implemented' });
    expect((await refused(() => h.plans.approve(plan.id, 'x'))).message).toBe(
      `Plan ${plan.id} is implemented; only a draft can be approved.`,
    );
    await h.plans.write({ ...plan, status: 'abandoned' });
    await refused(() => h.plans.approve(plan.id, 'x'));
    await h.plans.write({ ...plan, status: 'draft', brief: '   ' });
    expect((await refused(() => h.plans.approve(plan.id, 'x'))).message).toBe(
      `Plan ${plan.id} has an empty brief. Write what to build before approving.`,
    );
  });

  it('load reports a missing plan', async () => {
    const h = await createHarness(temp);
    expect((await refused(() => h.plans.load('plan-nope-abcdef'))).message).toBe(
      'There is no plan plan-nope-abcdef in .acadus/plans/.',
    );
  });

  it('load reports an unreadable plan with its reasons', async () => {
    const h = await createHarness(temp);
    await mkdir(path.join(h.base, '.acadus', 'plans'), { recursive: true });
    await writeFile(
      path.join(h.base, '.acadus', 'plans', 'plan-broken-abcdef.md'),
      'no front matter',
    );
    expect((await refused(() => h.plans.load('plan-broken-abcdef'))).message).toBe(
      'Plan plan-broken-abcdef cannot be read: The plan has no frontmatter.',
    );
  });

  it('load reports a file whose name and inner id differ', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan({ commit: false });
    await writeFile(
      path.join(h.base, '.acadus', 'plans', 'plan-other-abcdef.md'),
      renderPlan(plan),
    );
    expect((await refused(() => h.plans.load('plan-other-abcdef'))).message).toBe(
      `Plan plan-other-abcdef has the id ${plan.id} inside; the file name and the id must match.`,
    );
  });

  it('load trims the id it is given', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan({ commit: false });
    expect((await h.plans.load(`  ${plan.id}\n`)).id).toBe(plan.id);
  });

  it('list is newest first and skips plans that do not read', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan({ commit: false });
    await h.plans.write({ ...plan, id: 'plan-old-aaaaaa', createdAt: '2026-01-01T00:00:00Z' });
    await h.plans.write({ ...plan, id: 'plan-new-bbbbbb', createdAt: '2027-01-01T00:00:00Z' });
    await writeFile(path.join(h.base, '.acadus', 'plans', 'plan-bad-cccccc.md'), 'junk');
    await writeFile(path.join(h.base, '.acadus', 'plans', 'notes.txt'), 'junk');
    expect((await h.plans.list()).map((p) => p.id)).toEqual([
      'plan-new-bbbbbb',
      PLAN_ID,
      'plan-old-aaaaaa',
    ]);
  });

  it('list of a project without plans is empty', async () => {
    const h = await createHarness(temp);
    expect(await h.plans.list()).toEqual([]);
  });

  it('setStatus rewrites the file with the new status and keeps the rest', async () => {
    const h = await createHarness(temp);
    const plan = await h.approvedPlan({ commit: false });
    const updated = await h.plans.setStatus(plan.id, 'implemented');
    expect(updated).toEqual({ ...plan, status: 'implemented' });
    expect(await h.plans.load(plan.id)).toEqual(updated);
    await refused(() => h.plans.setStatus('plan-nope-abcdef', 'implemented'));
  });

  it('writes plans atomically and leaves no temporary file', async () => {
    const h = await createHarness(temp);
    await h.approvedPlan({ commit: false });
    const { readdir } = await import('node:fs/promises');
    expect(await readdir(path.join(h.base, '.acadus', 'plans'))).toEqual([`${PLAN_ID}.md`]);
  });
});

describe('what the plan prompt is told about the project', () => {
  it('says there is no manifest yet, no producers yet, or lists producers with outputs and tests', async () => {
    const h = await createHarness(temp);
    const manifest = path.join(h.base, '.acadus', 'manifest.yaml');
    expect(await h.plans.manifestSummary()).toBe(
      '- existing: script scripts/existing.py, outputs e',
    );
    await writeFile(manifest, 'version: 1\nproducers: []\n');
    expect(await h.plans.manifestSummary()).toBe('(no producers yet)');
    await writeFile(manifest, '');
    expect(await h.plans.manifestSummary()).toBe('(no producers yet)');
    await writeFile(
      manifest,
      `version: 1\nproducers:\n  - id: a\n    script: a.py\n    tests:\n      - idea: ${IDEA_ID}\n        version: 2\n      - idea: ${IDEA_ID}\n        version: 3\n  - id: b\n    script: b.py\n    artifacts:\n      - {id: x, kind: value, path: p.json, selector: "$.x"}\n      - {id: y, kind: figure, path: y.pdf}\n`,
    );
    expect(await h.plans.manifestSummary()).toBe(
      `- a: script a.py, outputs none, tests ${IDEA_ID}@2, ${IDEA_ID}@3\n- b: script b.py, outputs x, y`,
    );
    const { rm } = await import('node:fs/promises');
    await rm(manifest);
    expect(await h.plans.manifestSummary()).toBe('(no manifest yet)');
  });

  it('counts source files by language, most first, skipping hidden, build and environment folders', async () => {
    const h = await createHarness(temp);
    const put = async (rel: string) => {
      const target = path.join(h.base, ...rel.split('/'));
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, 'x');
    };
    await put('a.py');
    await put('b.PY');
    await put('sub/c.py');
    await put('d.tex');
    await put('e.ts');
    await put('notes.txt');
    await put('Makefile');
    await put('.py');
    for (const skipped of [
      '.venv',
      'venv',
      'node_modules',
      '__pycache__',
      'build',
      'out',
      '.idea',
      '.git',
      '.acadus',
    ]) {
      await put(`${skipped}/hidden.py`);
    }
    expect(await h.plans.languages()).toBe('- Python: 5\n- LaTeX: 1\n- TypeScript: 1');
  });

  it('says there are no source files when there are none', async () => {
    const h = await createHarness(temp);
    const { rm } = await import('node:fs/promises');
    await rm(path.join(h.base, 'scripts'), { recursive: true });
    expect(await h.plans.languages()).toBe('(no source files yet)');
  });

  it('does not follow a link to a folder (no endless walk through a cycle)', async () => {
    const h = await createHarness(temp);
    const { symlink } = await import('node:fs/promises');
    try {
      await symlink(h.base, path.join(h.base, 'scripts', 'loop'), 'dir');
    } catch {
      return;
    }
    expect(await h.plans.languages()).toBe('- Python: 1');
  });

  it('stops looking after 20,000 files', async () => {
    const h = await createHarness(temp);
    const dir = path.join(h.base, 'many');
    await mkdir(dir, { recursive: true });
    await Promise.all(
      Array.from({ length: 20_050 }, (_, i) => writeFile(path.join(dir, `f${i}.py`), '')),
    );
    const text = await h.plans.languages();
    const count = Number(/Python: (\d+)/.exec(text)?.[1]);
    expect(count).toBeLessThanOrEqual(20_000);
    expect(count).toBeGreaterThan(19_000);
  });
});
