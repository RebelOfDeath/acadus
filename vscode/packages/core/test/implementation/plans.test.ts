import { describe, expect, it } from 'vitest';
import type { Plan } from '../../src';
import {
  newPlanId,
  parsePlan,
  planPath,
  planSlug,
  randomSuffix,
  renderPlan,
  yamlScalar,
} from '../../src/implementation';

const ideaId = 'idea-trust-probe-l5hip2';

function plan(overrides: Partial<Plan> = {}): Plan {
  return {
    id: 'plan-trust-probe-m4n8r1',
    idea: { idea: ideaId, version: 2, kb: 'kb-3vw0f207sqhmnf7wbj3bk3fda8' },
    status: 'approved',
    createdAt: '2026-10-31T09:00:00Z',
    approvedAt: '2026-10-31T09:05:00Z',
    approvedBy: 'tester',
    title: 'Trust probe',
    brief: 'Measure calibration with and without uncertainty.',
    approach: 'Add a probe script.',
    acceptanceCriteria: [`Producer \`probe\` declares tests: ${ideaId}@2.`],
    smoke: { producer: 'probe', target: null, params: { n: '5' } },
    outOfScope: ['The manuscript'],
    ...overrides,
  };
}

const EXPECTED = `---
id: plan-trust-probe-m4n8r1
idea: ${ideaId}@2
kb: kb-3vw0f207sqhmnf7wbj3bk3fda8
status: approved
created_at: 2026-10-31T09:00:00Z
approved_at: 2026-10-31T09:05:00Z
approved_by: tester
---

# Trust probe

## Brief

Measure calibration with and without uncertainty.

## Approach

Add a probe script.

## Acceptance criteria

- Producer \`probe\` declares tests: ${ideaId}@2.

Smoke configuration:

\`\`\`yaml smoke
producer: probe
params:
  n: "5"
\`\`\`

## Out of scope

- The manuscript
`;

describe('plan file format', () => {
  it('render and parse round trip', () => {
    const original = plan();
    const text = renderPlan(original);
    expect(parsePlan(text)).toEqual(original);
    expect(text).toContain('```yaml smoke');
  });

  it('renders byte for byte what the Kotlin plugin writes', () => {
    expect(renderPlan(plan())).toBe(EXPECTED);
    expect(renderPlan(plan()).endsWith('\n')).toBe(true);
    expect(renderPlan(plan()).includes('\r')).toBe(false);
  });

  it('writes null for an unset approval and leaves kb out when unknown', () => {
    const draft = plan({
      status: 'draft',
      approvedAt: null,
      approvedBy: null,
      idea: { idea: ideaId, version: 1, kb: null },
    });
    const text = renderPlan(draft);
    expect(text).toContain('approved_at: null\napproved_by: null\n---');
    expect(text).not.toContain('kb:');
    expect(parsePlan(text)).toEqual(draft);
  });

  it('writes a target and the empty list of criteria and scope', () => {
    const p = plan({
      smoke: { producer: 'probe', target: 'box', params: {} },
      acceptanceCriteria: [],
      outOfScope: [],
    });
    const text = renderPlan(p);
    expect(text).toContain('```yaml smoke\nproducer: probe\ntarget: box\n```');
    expect(text).not.toContain('params:');
    expect(text).toContain('## Out of scope\n\n- Nothing beyond the brief.\n');
    const back = parsePlan(text)!;
    expect(back.smoke).toEqual({ producer: 'probe', target: 'box', params: {} });
    expect(back.outOfScope).toEqual(['Nothing beyond the brief.']);
    expect(back.acceptanceCriteria).toEqual([]);
  });

  it('keeps the first line of a multi-line title and folds line breaks in bullets', () => {
    const text = renderPlan(
      plan({
        title: 'First line\nsecond line',
        acceptanceCriteria: ['one\ntwo  '],
        outOfScope: ['a\nb'],
      }),
    );
    expect(text).toContain('\n# First line\n');
    expect(text).toContain('- one two\n');
    expect(text).toContain('- a b\n');
  });

  it('parse reads what a person edited', () => {
    const text = renderPlan(plan()).replace(
      '- Producer `probe` declares',
      '- Extra check by hand\n- Producer `probe` declares',
    );
    expect(parsePlan(text)?.acceptanceCriteria[0]).toBe('Extra check by hand');
  });

  it('reads a file saved with CRLF line endings', () => {
    const crlf = renderPlan(plan()).replaceAll('\n', '\r\n');
    const parsed = parsePlan(crlf);
    expect(parsed).toEqual(plan());
  });

  it('reads a hand-edited bullet style with asterisks and indented bullets', () => {
    const text = renderPlan(plan({ outOfScope: [] }))
      .replace(
        '- Producer `probe` declares tests: ' + ideaId + '@2.',
        '* star item\n  - indented item',
      )
      .replace('- Nothing beyond the brief.', '* Not the paper');
    const parsed = parsePlan(text)!;
    expect(parsed.acceptanceCriteria).toEqual(['star item', 'indented item']);
    expect(parsed.outOfScope).toEqual(['Not the paper']);
  });

  it('reads an unquoted timestamp as the text a person wrote', () => {
    const text = renderPlan(plan()).replace(
      'created_at: 2026-10-31T09:00:00Z',
      'created_at: 2026-10-31T11:00:00+02:00',
    );
    expect(parsePlan(text)?.createdAt).toBe('2026-10-31T11:00:00+02:00');
    const dateOnly = renderPlan(plan()).replace(
      'created_at: 2026-10-31T09:00:00Z',
      'created_at: 2026-10-31',
    );
    expect(parsePlan(dateOnly)?.createdAt).toBe('2026-10-31');
  });

  it('reads smoke parameters as the text written, whatever YAML makes of them', () => {
    const text = renderPlan(plan()).replace(
      'params:\n  n: "5"',
      'params:\n  n: 5.0\n  rate: 0.10\n  flag: true\n  name: hello\n  quoted: "7"\n  none:',
    );
    expect(parsePlan(text)?.smoke.params).toEqual({
      n: '5.0',
      rate: '0.10',
      flag: 'true',
      name: 'hello',
      quoted: '7',
      none: 'null',
    });
  });

  it('treats a blank target as none and a missing params block as empty', () => {
    const text = renderPlan(plan()).replace(
      'producer: probe\nparams:\n  n: "5"',
      'producer: probe\ntarget: "  "',
    );
    expect(parsePlan(text)?.smoke).toEqual({ producer: 'probe', target: null, params: {} });
  });

  it('takes the title from the first heading and falls back to the id', () => {
    const noTitle = renderPlan(plan()).replace('# Trust probe\n\n', '');
    expect(parsePlan(noTitle)?.title).toBe('plan-trust-probe-m4n8r1');
  });

  it('the last of two sections with the same name wins', () => {
    const text = `${renderPlan(plan())}\n## Brief\n\nSecond brief.\n`;
    expect(parsePlan(text)?.brief).toBe('Second brief.');
  });

  describe('parse rejects broken plans with reasons', () => {
    it('no front matter', () => {
      const problems: string[] = [];
      expect(parsePlan('no frontmatter', problems)).toBeUndefined();
      expect(problems).toEqual(['The plan has no frontmatter.']);
    });

    it('front matter that is not YAML or not a mapping', () => {
      for (const front of ['id: [unclosed', '- a\n- b', 'just text', '']) {
        const problems: string[] = [];
        expect(parsePlan(`---\n${front}\n---\n\n# x`, problems)).toBeUndefined();
        expect(problems).toEqual(["The plan's frontmatter is not valid YAML."]);
      }
    });

    it('no smoke configuration', () => {
      const noSmoke = renderPlan(plan()).replace(/```yaml smoke[\s\S]*?```/, '');
      const problems: string[] = [];
      expect(parsePlan(noSmoke, problems)).toBeUndefined();
      expect(problems).toEqual([
        'The plan has no smoke configuration (a `yaml smoke` block with a producer).',
      ]);
    });

    it('a smoke block without a producer or with invalid YAML', () => {
      for (const block of ['target: box', 'producer: [', '- a', 'producer: ""']) {
        const text = renderPlan(plan()).replace(
          /```yaml smoke[\s\S]*?```/,
          `\`\`\`yaml smoke\n${block}\n\`\`\``,
        );
        expect(parsePlan(text, [])).toBeUndefined();
      }
    });

    it('a bad id, idea or status are all reported at once', () => {
      const text = renderPlan(plan())
        .replace('id: plan-trust-probe-m4n8r1', 'id: nope')
        .replace(`idea: ${ideaId}@2`, 'idea: whatever')
        .replace('status: approved', 'status: maybe');
      const problems: string[] = [];
      expect(parsePlan(text, problems)).toBeUndefined();
      expect(problems).toEqual([
        "The plan id 'nope' is not plan-<slug>-<6 characters>.",
        "The plan's idea 'whatever' is not <idea id>@<version>.",
        "The plan's status 'maybe' is not draft, approved, implemented, or abandoned.",
      ]);
    });

    it('an idea version of 0 and an id with upper case are refused', () => {
      expect(parsePlan(renderPlan(plan()).replace('@2', '@0'), [])).toBeUndefined();
      expect(
        parsePlan(
          renderPlan(plan()).replace('plan-trust-probe-m4n8r1', 'Plan-trust-probe-m4n8r1'),
          [],
        ),
      ).toBeUndefined();
    });

    it('a missing status reads as the text null in the message', () => {
      const text = renderPlan(plan()).replace('status: approved\n', '');
      const problems: string[] = [];
      expect(parsePlan(text, problems)).toBeUndefined();
      expect(problems).toEqual([
        "The plan's status 'null' is not draft, approved, implemented, or abandoned.",
      ]);
    });

    it('never throws on garbage', () => {
      for (const text of [
        '',
        '---',
        '---\n---',
        '---\n\n---\n',
        '\u0000\u0001',
        '---\nid: 1\n---\n```yaml smoke',
      ]) {
        expect(() => parsePlan(text, [])).not.toThrow();
      }
    });
  });

  it('a duplicate key in the front matter takes the last value', () => {
    const text = renderPlan(plan()).replace(
      'status: approved\n',
      'status: draft\nstatus: approved\n',
    );
    expect(parsePlan(text)?.status).toBe('approved');
  });

  it('a unicode title and brief survive the round trip', () => {
    const original = plan({ title: 'Vertrauen ✓ 项目', brief: 'Größe 😀 messen' });
    expect(parsePlan(renderPlan(original))).toEqual(original);
  });
});

describe('plan ids', () => {
  it('slug is five words without stop words', () => {
    expect(planSlug('Does the trust probe beat the baseline?')).toBe('trust-probe-beat-baseline');
    expect(planSlug('one two three four five six seven')).toBe('one-two-three-four-five');
    expect(planSlug('The And Of')).toBe('plan');
    expect(planSlug('')).toBe('plan');
    expect(planSlug('Größe 项目')).toBe('gr-e');
    expect(planSlug('A/B test: v2.0!')).toBe('b-test-v2-0');
  });

  it('a new id is plan-<slug>-<6 characters> and valid', () => {
    for (let i = 0; i < 50; i++) {
      const id = newPlanId('Trust probe');
      expect(id).toMatch(/^plan-trust-probe-[a-z0-9]{6}$/);
    }
    expect(randomSuffix()).toMatch(/^[a-z0-9]{6}$/);
    expect(new Set(Array.from({ length: 50 }, () => randomSuffix())).size).toBeGreaterThan(40);
  });

  it('the plan path is under .acadus/plans', () => {
    expect(planPath('plan-x-abcdef')).toBe('.acadus/plans/plan-x-abcdef.md');
  });
});

describe('yaml scalars', () => {
  it('writes bare only what YAML would read back as the same text', () => {
    expect(yamlScalar('probe')).toBe('probe');
    expect(yamlScalar('a/b.c@d:e+f-g_h')).toBe('a/b.c@d:e+f-g_h');
    for (const reserved of ['null', 'true', 'false', 'yes', 'no', '5', '5.0', '-1', '+.5', '']) {
      expect(yamlScalar(reserved)).toBe(`"${reserved}"`);
    }
    expect(yamlScalar('has space')).toBe('"has space"');
    expect(yamlScalar('say "hi"')).toBe('"say \\"hi\\""');
    expect(yamlScalar('back\\slash')).toBe('"back\\\\slash"');
    expect(yamlScalar('Roham K.')).toBe('"Roham K."');
  });

  it('round trips awkward approver names and parameter values', () => {
    const p = plan({
      approvedBy: 'Dr. "Q" Name',
      smoke: {
        producer: 'probe',
        target: null,
        params: { 'a b': 'x: y', n: '007', t: 'true', e: '' },
      },
    });
    expect(parsePlan(renderPlan(p))).toEqual(p);
  });
});
