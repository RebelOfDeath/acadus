import { describe, expect, it } from 'vitest';
import {
  ManifestUnreadableError,
  type ManifestWriteOutcome,
  type ManifestWriteService,
  type Producer,
} from '@acadus/core';
import { ScriptedPrompts } from '@acadus/core/testing';
import type {
  ArtifactCandidateData,
  DeclareArtifactValues,
  RegisterProducerValues,
} from '@acadus/webview-ui/forms';
import {
  artifactAnchor,
  declareArtifactFlow,
  registerProducerFlow,
} from '../../../src/forms/producerFlows';
import { askPromote, promoteFormat } from '../../../src/forms/promote';
import { chooseMigrationTarget, uncommittedMessage } from '../../../src/forms/templateFlow';
import { DEFAULT_TEMPLATES } from '../../../src/forms/templates';

const candidates: ArtifactCandidateData[] = [
  { suggestedId: 'fig_loss', kind: 'figure', path: 'figures/loss.png' },
  { suggestedId: 'm', kind: 'value', path: 'results/m.json' },
];

function manifest(outcome: Partial<ManifestWriteOutcome> = {}, fail?: Error) {
  const registered: Producer[] = [];
  const declared: unknown[] = [];
  const service: Pick<ManifestWriteService, 'registerProducer' | 'declareArtifact'> = {
    async registerProducer(producer) {
      if (fail) throw fail;
      registered.push(producer);
      return {
        producerId: producer.id,
        artifactId: producer.artifacts[0]?.id ?? '',
        created: true,
        problems: [],
        ...outcome,
      };
    },
    async declareArtifact(request) {
      if (fail) throw fail;
      declared.push(request);
      return {
        producerId: request.producerId ?? 'p',
        artifactId: request.artifact.id,
        created: true,
        problems: [],
        ...outcome,
      };
    },
  };
  return { service, registered, declared };
}

describe('registerProducerFlow (PRV-17)', () => {
  const values: RegisterProducerValues = {
    producerId: 'train',
    artifacts: [
      { id: 'fig_loss', kind: 'figure', path: 'figures/loss.png', selector: null, format: null },
      { id: 'm', kind: 'value', path: 'results/m.json', selector: '$.acc', format: '.2%' },
    ],
  };

  it('says so and writes nothing when the scan found no calls', async () => {
    const prompts = new ScriptedPrompts().willNotify(undefined);
    const m = manifest();
    const result = await registerProducerFlow({
      scriptPath: 'scripts/x.py',
      candidates: [],
      form: async () => {
        throw new Error('the form must not open');
      },
      manifest: m.service,
      prompts,
    });
    expect(result).toBe('no-candidates');
    expect(prompts.callsOf('notify')[0]?.args).toMatchObject({
      message: 'No artifact-producing calls detected in scripts/x.py.',
      detail: 'Acadus looks for savefig, to_csv, json.dump, etc.',
    });
    expect(m.registered).toEqual([]);
  });

  it.each([
    ['analysis/fit.R', 'ggsave'],
    ['analysis/fit.jl', 'savefig'],
    ['analysis/fit.m', 'saveas'],
    ['analysis/fit.do', 'graph export'],
  ])('names the calls of the language when %s has none', async (scriptPath, call) => {
    const prompts = new ScriptedPrompts().willNotify(undefined);
    const m = manifest();
    await registerProducerFlow({
      scriptPath,
      candidates: [],
      form: async () => undefined,
      manifest: m.service,
      prompts,
    });
    const detail = (prompts.callsOf('notify')[0]?.args as { detail: string }).detail;
    expect(detail).toContain(call);
    expect(detail).not.toContain('to_csv');
  });

  it('registers the producer with the checked artifacts and confirms with their count', async () => {
    const prompts = new ScriptedPrompts().willNotify(undefined);
    const m = manifest({ problems: ['Artifact id fig_loss exists, renamed to fig_loss_2.'] });
    const result = await registerProducerFlow({
      scriptPath: 'scripts/train.py',
      candidates,
      form: async (data) => {
        expect(data.candidates).toHaveLength(2);
        return values;
      },
      manifest: m.service,
      prompts,
    });
    expect(result).toBe('registered');
    expect(m.registered[0]).toMatchObject({
      id: 'train',
      script: 'scripts/train.py',
      interpreter: 'project',
      artifacts: [
        { id: 'fig_loss', kind: 'figure', path: 'figures/loss.png' },
        { id: 'm', kind: 'value', path: 'results/m.json', selector: '$.acc', format: '.2%' },
      ],
    });
    // Blank selector and format are left out, not written as null.
    expect(m.registered[0]?.artifacts[0]).not.toHaveProperty('selector');
    expect(prompts.callsOf('notify')[0]?.args).toMatchObject({
      level: 'info',
      message: "Producer 'train' with 2 artifact(s) added to manifest.",
      detail: 'Artifact id fig_loss exists, renamed to fig_loss_2.',
    });
  });

  it('does nothing when the form is cancelled or no row is checked', async () => {
    const m = manifest();
    const prompts = new ScriptedPrompts();
    const run = (form: () => Promise<RegisterProducerValues | undefined>) =>
      registerProducerFlow({ scriptPath: 'a.py', candidates, form, manifest: m.service, prompts });
    expect(await run(async () => undefined)).toBe('cancelled');
    expect(await run(async () => ({ producerId: 'a', artifacts: [] }))).toBe('nothing-selected');
    expect(m.registered).toEqual([]);
    expect(prompts.calls).toEqual([]);
  });

  it('reports an unreadable manifest instead of throwing', async () => {
    const prompts = new ScriptedPrompts().willNotify(undefined);
    const result = await registerProducerFlow({
      scriptPath: 'a.py',
      candidates,
      form: async () => values,
      manifest: manifest({}, new ManifestUnreadableError('manifest.yaml: bad indentation')).service,
      prompts,
    });
    expect(result).toBe('failed');
    expect(prompts.callsOf('notify')[0]?.args).toMatchObject({
      level: 'error',
      detail: 'manifest.yaml: bad indentation',
    });
  });
});

describe('declareArtifactFlow', () => {
  const values: DeclareArtifactValues = {
    producerId: '',
    artifact: { id: 'acc', kind: 'value', path: 'results/m.json', selector: '$.acc', format: null },
    extraInputs: ['data/x.csv'],
  };

  it('declares the artifact, copies the anchor with the id that was written, and tells the user', async () => {
    const prompts = new ScriptedPrompts().willNotify(undefined);
    const m = manifest({ artifactId: 'acc_2', problems: ['renamed'] });
    const copied: string[] = [];
    const result = await declareArtifactFlow({
      scriptPath: 'scripts/train.py',
      candidate: candidates[1]!,
      form: async () => values,
      manifest: m.service,
      prompts,
      copyToClipboard: (text) => void copied.push(text),
    });
    expect(result).toBe('declared');
    // A blank producer id goes through as null so the manifest picks one.
    expect(m.declared[0]).toMatchObject({
      script: 'scripts/train.py',
      producerId: null,
      extraInputs: ['data/x.csv'],
    });
    expect(copied).toEqual(['\\acadusvalue{acc_2}']);
    expect(prompts.callsOf('notify')[0]?.args).toMatchObject({
      message: "Artifact 'acc_2' declared in manifest.",
      detail: 'renamed\n\nAnchor snippet copied to clipboard:\n\\acadusvalue{acc_2}',
    });
  });

  it('copies a figure anchor with the include line', () => {
    expect(artifactAnchor({ id: 'fig_loss', kind: 'figure', path: 'figures/loss.png' })).toBe(
      '% acadus:figure id=fig_loss\n\\includegraphics{figures/loss.png}',
    );
  });

  it('does nothing when cancelled and reports a failing write', async () => {
    const copied: string[] = [];
    const base = {
      scriptPath: 'a.py',
      candidate: candidates[0]!,
      copyToClipboard: (t: string) => void copied.push(t),
    };
    expect(
      await declareArtifactFlow({
        ...base,
        form: async () => undefined,
        manifest: manifest().service,
        prompts: new ScriptedPrompts(),
      }),
    ).toBe('cancelled');
    const prompts = new ScriptedPrompts().willNotify(undefined);
    expect(
      await declareArtifactFlow({
        ...base,
        form: async () => values,
        manifest: manifest({}, new ManifestUnreadableError('nope')).service,
        prompts,
      }),
    ).toBe('failed');
    expect(copied).toEqual([]);
    // Anything but an unreadable manifest is not swallowed.
    await expect(
      declareArtifactFlow({
        ...base,
        form: async () => values,
        manifest: manifest({}, new Error('bug')).service,
        prompts: new ScriptedPrompts(),
      }),
    ).rejects.toThrow('bug');
  });
});

describe('chooseMigrationTarget (SUP-22)', () => {
  it('goes straight to the pick for a clean project and lists six templates when the current one is ICML', async () => {
    const prompts = new ScriptedPrompts().willPick((items) => items[0]?.value);
    const target = await chooseMigrationTarget({
      prompts,
      templates: DEFAULT_TEMPLATES,
      currentId: 'icml',
      uncommittedChanges: undefined,
    });
    const items = prompts.callsOf('pick')[0]?.args as { value: string; picked: boolean }[];
    expect(items).toHaveLength(6);
    expect(items.map((i) => i.value)).not.toContain('icml');
    expect(items[0]?.picked).toBe(true);
    expect(target).toBe('plain');
    expect(prompts.callsOf('confirm')).toHaveLength(0);
  });

  it('warns about uncommitted changes with their count and stops when cancelled', async () => {
    const prompts = new ScriptedPrompts().willConfirm(false);
    const target = await chooseMigrationTarget({
      prompts,
      templates: DEFAULT_TEMPLATES,
      currentId: 'plain',
      uncommittedChanges: 1,
    });
    expect(target).toBeUndefined();
    expect(prompts.callsOf('confirm')[0]?.args).toMatchObject({
      title: 'Acadus: Uncommitted Changes',
      level: 'danger',
      confirmLabel: 'Proceed Anyway',
      message: expect.stringContaining('1 uncommitted change(s)') as string,
    });
    expect(prompts.callsOf('pick')).toHaveLength(0);
  });

  it('continues after Proceed Anyway', async () => {
    const prompts = new ScriptedPrompts().willConfirm(true).willPick('acm');
    expect(
      await chooseMigrationTarget({
        prompts,
        templates: DEFAULT_TEMPLATES,
        currentId: 'plain',
        uncommittedChanges: 3,
      }),
    ).toBe('acm');
  });

  it('does not warn when the count is zero, and returns undefined when the pick is dismissed', async () => {
    const prompts = new ScriptedPrompts().willPick(undefined);
    expect(
      await chooseMigrationTarget({
        prompts,
        templates: DEFAULT_TEMPLATES,
        currentId: 'plain',
        uncommittedChanges: 0,
      }),
    ).toBeUndefined();
    expect(prompts.callsOf('confirm')).toHaveLength(0);
  });

  it('writes the warning without the dash of the plugin text', () => {
    expect(uncommittedMessage(2)).not.toMatch(/[\u2014\u2013]/);
  });
});

describe('askPromote (IDX-14)', () => {
  it('asks the statistic and the format and returns both', async () => {
    const prompts = new ScriptedPrompts().willPick('std').willInput('%.2f');
    expect(
      await askPromote(prompts, { label: 'run r1, accuracy', withStat: true, hasTexFile: true }),
    ).toEqual({
      stat: 'std',
      format: '%.2f',
    });
    expect((prompts.callsOf('input')[0]?.args as { prompt: string }).prompt).toContain(
      'Inserts \\acadusvalue{...} at the caret',
    );
  });

  it('uses mean for a single run and says where the macro goes without a .tex file', async () => {
    const prompts = new ScriptedPrompts().willInput('%.3f');
    expect(
      await askPromote(prompts, { label: 'run r1, accuracy', withStat: false, hasTexFile: false }),
    ).toEqual({
      stat: 'mean',
      format: '%.3f',
    });
    expect(prompts.callsOf('pick')).toHaveLength(0);
    expect((prompts.callsOf('input')[0]?.args as { prompt: string }).prompt).toContain(
      'copied to the clipboard',
    );
  });

  it('drops the default format for the statistic n', () => {
    expect(promoteFormat('n', '%.3f')).toBe('');
    expect(promoteFormat('n', '%d')).toBe('%d');
    expect(promoteFormat('mean', '  %.1f ')).toBe('%.1f');
    expect(promoteFormat('mean', '')).toBe('');
  });

  it('returns undefined when a step is dismissed', async () => {
    expect(
      await askPromote(new ScriptedPrompts().willPick(undefined), {
        label: 'x',
        withStat: true,
        hasTexFile: true,
      }),
    ).toBeUndefined();
    expect(
      await askPromote(new ScriptedPrompts().willInput(undefined), {
        label: 'x',
        withStat: false,
        hasTexFile: true,
      }),
    ).toBeUndefined();
  });
});
