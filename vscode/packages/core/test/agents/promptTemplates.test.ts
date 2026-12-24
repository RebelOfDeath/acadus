import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  IMPLEMENT_TEMPLATE,
  PLAN_TEMPLATE,
  PromptTemplate,
  PromptTemplates,
  REWRITE_SYSTEM,
  TEMPLATE_MIGRATION_RECONCILE,
  TEXT_CHECK_SYSTEM,
  TEXT_WORDING_SYSTEM,
} from '../../src/agents';
import { InMemoryResources, sourceResources, sourceResourcesRoot } from '../../src/testing';

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

describe('PromptTemplates', () => {
  const templates = new PromptTemplates(sourceResources());

  it('testEveryIndexedTemplateLoadsAtItsCurrentVersion', async () => {
    const ids = await templates.ids();
    expect([...ids]).toEqual(
      expect.arrayContaining([REWRITE_SYSTEM, TEMPLATE_MIGRATION_RECONCILE]),
    );
    expect([...ids].sort()).toEqual(
      [
        IMPLEMENT_TEMPLATE,
        PLAN_TEMPLATE,
        REWRITE_SYSTEM,
        TEMPLATE_MIGRATION_RECONCILE,
        TEXT_CHECK_SYSTEM,
        TEXT_WORDING_SYSTEM,
      ].sort(),
    );
    for (const id of ids) {
      const template = await templates.load(id);
      expect(template.id).toBe(id);
      expect(template.text.trim()).not.toBe('');
      expect(template.ref).toEqual({ id, version: template.version });
    }
  });

  it('testRewriteSystemPromptIsTheTextThatShippedBeforeTemplatesExisted', async () => {
    const template = await templates.load(REWRITE_SYSTEM);
    expect(template.version).toBe(1);
    expect(sha256(template.text)).toBe(
      'c6ad3ffa5626c7efc0aaa6e575717d9ba044dd8e286b1947e7b735297469c3c0',
    );
  });

  it('AGT-07, DSK-43, RWR-05: the bundled files are byte-identical to the plugin resources', async () => {
    const digest = async (relative: string) =>
      createHash('sha256')
        .update(await readFile(path.join(sourceResourcesRoot(), relative)))
        .digest('hex');
    expect({
      'prompts/implement/v1.txt': await digest('prompts/implement/v1.txt'),
      'prompts/plan/v1.txt': await digest('prompts/plan/v1.txt'),
      'prompts/rewrite.system/v1.txt': await digest('prompts/rewrite.system/v1.txt'),
      'prompts/template-migration.reconcile/v1.txt': await digest(
        'prompts/template-migration.reconcile/v1.txt',
      ),
      'prompts/text-check.system/v1.txt': await digest('prompts/text-check.system/v1.txt'),
      'prompts/text-wording.system/v1.txt': await digest('prompts/text-wording.system/v1.txt'),
      'prompts/index.properties': await digest('prompts/index.properties'),
      'reference.conf': await digest('reference.conf'),
    }).toEqual({
      'prompts/implement/v1.txt':
        'e29cbcd16ff6e963f21346984d1d2a0ce83be6ddaf60d66c6347a95aa90b0fe9',
      'prompts/plan/v1.txt': 'f8f7c7864dc3cb740f9b97fb70696f61847c2ee75b2ff9f65247b94641ea8a87',
      'prompts/rewrite.system/v1.txt':
        'c6ad3ffa5626c7efc0aaa6e575717d9ba044dd8e286b1947e7b735297469c3c0',
      'prompts/template-migration.reconcile/v1.txt':
        '2d31d272b23544b8977c03c1e803e16788f73746d99984e25d81e7a8fc443fe5',
      'prompts/text-check.system/v1.txt':
        'd6f09de85cce3d33736b85212275f8da80d532be621de5359eabfe8c65887935',
      'prompts/text-wording.system/v1.txt':
        'c438f73f53a560bd7b45fd16a9ef4589712c8ec753e3203be21fc437fa205a5d',
      'prompts/index.properties':
        'a584c42e807beb9c71713e0a9fcf1013b8b98ee0140f37c853cc9e6c6960f3b6',
      'reference.conf': '18fad3b176cd3b3c76b4c2b9e6e363f80c4a5e9ecf979b7c6b8d73c5e5f017de',
    });
  });

  it('AGT-07: loading implement with no version returns v1', async () => {
    expect((await templates.load('implement')).version).toBe(1);
  });

  it('the migration template renders to the prompt the plugin built inline', async () => {
    const legacy = (displayName: string, skill: string, referenceMainTex: string) =>
      [
        `This LaTeX manuscript is being migrated to the ${displayName} template.`,
        'main.tex (in the current directory) is the root document. It may \\input or \\include',
        'other .tex files in this directory or its subdirectories (e.g. one file per section);',
        "check for those and reconcile them too wherever the new venue's conventions apply to",
        'their content, not just main.tex.',
        "The venue's class/style files in this directory have already been swapped in.",
        "Reconcile the manuscript against the venue's conventions below, making the MINIMUM",
        'changes necessary for compliance. Preserve all real author-written content exactly:',
        'title, author names/affiliations if present, abstract, section text, tables, figures,',
        'and citations. Only adjust what the new venue actually requires: preamble/class',
        'options, caption placement, class-specific author/affiliation macros, the',
        'anonymization mechanism, and bibliography style commands. Reply with a short',
        'plain-text summary of what you changed and why.',
        '',
        "=== New venue's style-adherence rules ===",
        skill,
        '',
        "=== New venue's reference main.tex skeleton (for structure only, not content) ===",
        referenceMainTex,
        '',
      ].join('\n');
    const template = await templates.load(TEMPLATE_MIGRATION_RECONCILE);
    for (const [name, skill, main] of [
      [
        'ACM',
        '# Rules\n- one\n- two',
        '\\documentclass{acmart}\n\\begin{document}\\end{document}\n',
      ],
      ['IEEE $1', 'rule with $& and {{template}} inside', 'main with \\\\ and $$'],
      ['Springer', '', ''],
    ] as const) {
      expect(template.render({ template: name, skill, referenceMainTex: main })).toBe(
        legacy(name, skill, main),
      );
    }
  });

  it('testRenderedValuesAreNotScannedForPlaceholders', () => {
    const template = new PromptTemplate('t', 1, 'a {{x}} b {{y}}');
    expect(template.render({ x: '{{y}}', y: '2' })).toBe('a {{y}} b 2');
  });

  it('AGT-07: a value containing {{x}} is inserted literally', () => {
    expect(new PromptTemplate('t', 1, '[{{v}}]').render({ v: 'has {{x}} in it' })).toBe(
      '[has {{x}} in it]',
    );
  });

  it('testMissingVariableIsAnError', () => {
    expect(() => new PromptTemplate('t', 1, 'a {{x}}').render({})).toThrow(/\{\{x\}\}/);
  });

  it('testTextWithoutPlaceholdersIsReturnedAsIs', () => {
    expect(new PromptTemplate('t', 1, 'plain {text}').render()).toBe('plain {text}');
  });

  it('testUnknownTemplateAndVersionAreErrors', async () => {
    await expect(templates.load('nope')).rejects.toThrow('No prompt template named nope');
    await expect(templates.load(REWRITE_SYSTEM, 99)).rejects.toThrow(
      'Prompt template rewrite.system has no version 99',
    );
  });

  describe('edge cases', () => {
    it('placeholder names start with a letter and use letters, digits and underscores', () => {
      const template = new PromptTemplate('t', 1, '{{a_1}} {{1a}} {{ a }} {{a-b}}');
      expect(template.render({ a_1: 'x' })).toBe('x {{1a}} {{ a }} {{a-b}}');
    });

    it('a variable named like an Object property is still missing', () => {
      expect(() => new PromptTemplate('t', 1, '{{constructor}}').render({})).toThrow();
    });

    it('the same placeholder twice gets the same value; dollar signs stay literal', () => {
      expect(new PromptTemplate('t', 1, '{{a}}-{{a}}').render({ a: '$1$&' })).toBe('$1$&-$1$&');
    });

    it('reads the index with comments, blank lines, colons and CRLF', async () => {
      const resources = new InMemoryResources({
        'prompts/index.properties': '# note\r\n\r\n! other\r\na = 2\r\nb: 3\r\n',
        'prompts/a/v2.txt': 'A2',
        'prompts/b/v3.txt': 'B3',
      });
      const custom = new PromptTemplates(resources);
      expect([...(await custom.ids())].sort()).toEqual(['a', 'b']);
      expect((await custom.load('a')).text).toBe('A2');
      expect((await custom.load('b')).version).toBe(3);
    });

    it('a missing index means no templates, and a non-numeric version is an error', async () => {
      const empty = new PromptTemplates(new InMemoryResources({}));
      expect((await empty.ids()).size).toBe(0);
      await expect(empty.load('x')).rejects.toThrow('No prompt template named x');
      const broken = new PromptTemplates(
        new InMemoryResources({ 'prompts/index.properties': 'x=abc' }),
      );
      await expect(broken.load('x')).rejects.toThrow('No prompt template named x');
    });
  });
});

describe('PromptContentTest', () => {
  const templates = new PromptTemplates(sourceResources());

  it('testImplementPromptStatesTheRules', async () => {
    const text = (await templates.load('implement')).text.toLowerCase();
    for (const needle of [
      'only in the current directory',
      'small steps',
      'co-authored-by',
      'never push',
      'never merge',
      '.acadus/runs/',
      '.acadus/implementations/',
      'manuscript',
      'tests: idea@version',
      'acadus-exp',
      'smoke',
      'summary',
      'deviations',
      'assumptions_changed',
      'hard',
    ]) {
      expect(text, `the implement prompt lacks '${needle}'`).toContain(needle);
    }
    expect(text).toContain('mention of an ai');
  });

  it('testPromptsNameTheirVersionAndKeepPlaceholdersToTheKnownSet', async () => {
    const implement = await templates.load('implement');
    const plan = await templates.load('plan');
    expect(implement.version).toBe(1);
    expect(plan.version).toBe(1);
    const names = (text: string) =>
      new Set([...text.matchAll(/\{\{([a-z_]+)}}/g)].map((match) => match[1]));
    expect(names(implement.text)).toEqual(
      new Set(['plan_id', 'idea_ref', 'branch', 'base_commit', 'idea_id', 'idea_version']),
    );
    expect(names(plan.text)).toEqual(
      new Set([
        'idea_id',
        'idea_type',
        'idea_version',
        'idea_status',
        'idea_statement',
        'grounding',
        'trajectory',
        'manifest',
        'languages',
      ]),
    );
  });

  it('testPromptsFollowTheHouseStyle', async () => {
    for (const id of ['implement', 'plan']) {
      const { text } = await templates.load(id);
      expect(/[\u2014\u2013]/.test(text) || text.includes(' -- '), `${id} has a dash`).toBe(false);
    }
  });
});
