import { describe, expect, it } from 'vitest';
import {
  artifactKind,
  effectiveManuscriptRoot,
  parseDeclareArtifactValues,
  parseFeedbackValues,
  parseInitializeValues,
  parseRecordResultValues,
  parseRegisterProducerValues,
} from '../../../src/forms/values';

const templates = ['plain', 'acm', 'icml'];

describe('parseInitializeValues', () => {
  it('reads a well formed message', () => {
    expect(
      parseInitializeValues(
        {
          manuscriptRoot: 'paper',
          paperTemplate: 'acm',
          createExampleProducer: true,
          initGit: true,
          appendRequirements: false,
          gitignoreArtifacts: true,
          connectOverleaf: true,
        },
        templates,
      ),
    ).toEqual({
      manuscriptRoot: 'paper',
      paperTemplate: 'acm',
      createExampleProducer: true,
      initGit: true,
      appendRequirements: false,
      gitignoreArtifacts: true,
      connectOverleaf: true,
    });
  });

  it('uses the plugin defaults for what is missing or of the wrong type, and plain for an unknown template', () => {
    expect(
      parseInitializeValues(
        { paperTemplate: 'nope', initGit: 'yes', manuscriptRoot: 3 },
        templates,
      ),
    ).toEqual({
      manuscriptRoot: 'paper',
      paperTemplate: 'plain',
      createExampleProducer: false,
      initGit: false,
      appendRequirements: true,
      gitignoreArtifacts: false,
      connectOverleaf: false,
    });
  });

  it('refuses anything that is not an object', () => {
    for (const bad of [null, undefined, 'x', 5, [], [{}]])
      expect(parseInitializeValues(bad, templates)).toBeUndefined();
  });

  it('keeps a manuscript root with spaces and unicode as it is', () => {
    expect(
      parseInitializeValues({ manuscriptRoot: 'Arbeit 日本/paper' }, templates)?.manuscriptRoot,
    ).toBe('Arbeit 日本/paper');
  });

  it('treats a blank root as paper when the scaffold runs', () => {
    expect(effectiveManuscriptRoot('')).toBe('paper');
    expect(effectiveManuscriptRoot('  \t')).toBe('paper');
    expect(effectiveManuscriptRoot('manuscript')).toBe('manuscript');
  });
});

describe('artifactKind', () => {
  it('keeps figure and turns anything else into value, as the plugin cell does', () => {
    expect(artifactKind('figure')).toBe('figure');
    expect(artifactKind('FIGURE')).toBe('figure');
    expect(artifactKind('table')).toBe('value');
    expect(artifactKind(undefined)).toBe('value');
    expect(artifactKind(3)).toBe('value');
  });
});

describe('parseRegisterProducerValues', () => {
  it('trims fields and turns blank selector and format into null', () => {
    expect(
      parseRegisterProducerValues({
        producerId: '  train ',
        artifacts: [
          {
            id: ' fig_loss ',
            kind: 'figure',
            path: ' figures/loss.png ',
            selector: '  ',
            format: '',
          },
          { id: 'm', kind: 'other', path: 'results/m.json', selector: ' $.acc ', format: ' .2% ' },
        ],
      }),
    ).toEqual({
      producerId: 'train',
      artifacts: [
        { id: 'fig_loss', kind: 'figure', path: 'figures/loss.png', selector: null, format: null },
        { id: 'm', kind: 'value', path: 'results/m.json', selector: '$.acc', format: '.2%' },
      ],
    });
  });

  it('drops entries that are not objects and survives a missing list', () => {
    expect(parseRegisterProducerValues({ producerId: 'x', artifacts: [1, null, 'a'] })).toEqual({
      producerId: 'x',
      artifacts: [],
    });
    expect(parseRegisterProducerValues({ producerId: 'x' })).toEqual({
      producerId: 'x',
      artifacts: [],
    });
    expect(parseRegisterProducerValues('x')).toBeUndefined();
  });
});

describe('parseDeclareArtifactValues', () => {
  it('reads the artifact and the extra inputs', () => {
    expect(
      parseDeclareArtifactValues({
        producerId: ' p ',
        artifact: { id: 'acc', kind: 'value', path: 'r.json', selector: '$.acc', format: null },
        extraInputs: [' data/a.csv ', '', 4, 'b.csv'],
      }),
    ).toEqual({
      producerId: 'p',
      artifact: { id: 'acc', kind: 'value', path: 'r.json', selector: '$.acc', format: null },
      extraInputs: ['data/a.csv', 'b.csv'],
    });
  });

  it('refuses a message without an artifact', () => {
    expect(parseDeclareArtifactValues({ producerId: 'p' })).toBeUndefined();
    expect(parseDeclareArtifactValues(null)).toBeUndefined();
  });
});

describe('parseRecordResultValues', () => {
  const outcomes = ['supports', 'contradicts', 'mixed', 'inconclusive'];

  it('trims and accepts a listed outcome with a statement', () => {
    expect(
      parseRecordResultValues(
        { outcome: 'mixed', statement: '  It held. ', tests: ' idea-a-abcdef@2 ' },
        outcomes,
      ),
    ).toEqual({
      outcome: 'mixed',
      statement: 'It held.',
      tests: 'idea-a-abcdef@2',
    });
  });

  it('refuses a blank statement and an outcome that is not offered', () => {
    expect(
      parseRecordResultValues({ outcome: 'mixed', statement: '   ' }, outcomes),
    ).toBeUndefined();
    expect(parseRecordResultValues({ outcome: 'great', statement: 'x' }, outcomes)).toBeUndefined();
  });
});

describe('parseFeedbackValues', () => {
  it('keeps drafts with a statement, once each, within range', () => {
    expect(
      parseFeedbackValues(
        {
          drafts: [
            { index: 1, label: ' T ', statement: ' S ', rationale: ' W ' },
            { index: 1, label: 'dup', statement: 'dup' },
            { index: 5, statement: 'out of range' },
            { index: 0, statement: '  ' },
            { index: 'x', statement: 'bad index' },
            'junk',
          ],
        },
        2,
      ),
    ).toEqual({ drafts: [{ index: 1, label: 'T', statement: 'S', rationale: 'W' }] });
  });

  it('refuses a message without a list', () => {
    expect(parseFeedbackValues({}, 2)).toBeUndefined();
  });
});
