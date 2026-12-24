import { describe, expect, it } from 'vitest';
import {
  EMPTY_SNAPSHOT,
  type HoverModel,
  type ArtifactView,
  type EditorSnapshot,
  guttersFor,
  hoverFor,
  inlayHintsFor,
  lensesFor,
  problemsFor,
  provenanceLines,
  staleMessage,
  staleValueSpans,
  readableTime,
  ruleProblemsFor,
} from '../../../src/editor/model';
import { type BindingSpan, scanBindings } from '../../../src/editor/scan';

function artifact(partial: Partial<ArtifactView> & { id: string }): ArtifactView {
  return {
    kind: 'value',
    path: 'results/metrics.json',
    producerId: 'train',
    producerSummary: 'scripts/train.py',
    inputs: ['data/iris.csv', 'scripts/train.py'],
    reason: 'NONE',
    value: undefined,
    fingerprint: undefined,
    superseded: undefined,
    ...partial,
  };
}

function snapshot(...artifacts: ArtifactView[]): EditorSnapshot {
  return { version: 1, ready: true, artifacts: new Map(artifacts.map((a) => [a.id, a])) };
}

const FRESH = artifact({
  id: 'acc',
  value: '0.924',
  fingerprint: { commit: 'abc123', producedAt: '2026-11-20T10:00:00Z' },
});

describe('problemsFor (MAN-25, LaTeXStaleArtifactInspectionTest)', () => {
  it('testAnUnknownValueIdIsReportedOnTheWholeMacro', () => {
    const text = 'Accuracy \\acadusvalue{nope}.';
    const problems = problemsFor(scanBindings(text), snapshot());
    expect(problems).toHaveLength(1);
    expect(problems[0]?.message).toBe('Unknown artifact id: nope');
    expect(text.slice(problems[0]?.span.start, problems[0]?.span.end)).toBe('\\acadusvalue{nope}');
    expect(problems[0]?.code).toBe('unknown_artifact');
  });

  it('testAValueThatWasNeverProducedIsReportedAsOutOfDate', () => {
    const problems = problemsFor(
      scanBindings('Accuracy \\acadusvalue{acc}.'),
      snapshot(artifact({ id: 'acc', reason: 'NEVER_PRODUCED' })),
    );
    // Which result, why and from which producer, so rows in the Problems panel differ.
    expect(problems.map((p) => p.message)).toEqual([
      'acc is out of date: never produced. Its producer is train; regenerate it from the Acadus view or the Regenerate code lens.',
    ]);
    expect(problems[0]?.code).toBe('never_produced');
  });

  it('gives every stale binding a message of its own', () => {
    const snap = snapshot(
      artifact({ id: 'a', reason: 'INPUT_CHANGED', producerId: 'p1' }),
      artifact({ id: 'b', reason: 'INPUT_CHANGED', producerId: 'p2' }),
    );
    const messages = problemsFor(scanBindings('\\acadusvalue{a} \\acadusvalue{b}'), snap).map(
      (p) => p.message,
    );
    expect(new Set(messages).size).toBe(2);
    expect(messages[1]).toContain('Its producer is p2');
  });

  it('testAFigureCommentWithAnUnknownIdIsStillReported', () => {
    const problems = problemsFor(
      scanBindings('% acadus:figure id=missing_fig\n\\includegraphics{x.png}\n'),
      snapshot(),
    );
    expect(problems.map((p) => p.message)).toEqual(['Unknown artifact id: missing_fig']);
  });

  it('testTextThatMerelyMentionsTheMacroIsLeftAlone', () => {
    const text = 'Use \\texttt{\\textbackslash acadusvalue} to bind values.';
    expect(problemsFor(scanBindings(text), snapshot())).toEqual([]);
  });

  it('maps every reason to the Kotlin text, and a fresh artifact to none', () => {
    expect(staleMessage('INPUT_CHANGED')).toBe('Artifact is out of date with its producing code');
    expect(staleMessage('FINGERPRINT_VERSION')).toBe(
      'Artifact is out of date with its producing code',
    );
    expect(staleMessage('OUTPUT_MISSING')).toBe('Artifact is out of date with its producing code');
    expect(staleMessage('VALUE_MISMATCH')).toBe('Value does not match its source artifact');
    expect(staleMessage('OUTPUT_DRIFTED')).toBe('Output changed outside Acadus');
    expect(staleMessage('NONE')).toBeUndefined();
    expect(problemsFor(scanBindings('\\acadusvalue{acc}'), snapshot(FRESH))).toEqual([]);
  });

  it('adds the superseded warning to a value macro and never to a figure comment', () => {
    const message =
      "This value comes from experiment 'sweep', configuration a, but 1 newer finished run of that configuration exists (the latest ended at an unknown time).";
    const snap = snapshot(
      artifact({ id: 'acc', superseded: message }),
      artifact({ id: 'fig', kind: 'figure', superseded: message }),
    );
    const problems = problemsFor(scanBindings('\\acadusvalue{acc}\n% acadus:figure id=fig'), snap);
    expect(problems.map((p) => [p.kind, p.code])).toEqual([['superseded', 'superseded']]);
    expect(problems[0]?.message).toBe(message);
  });

  it('reports a stale and superseded value twice, with different codes', () => {
    const snap = snapshot(artifact({ id: 'acc', reason: 'INPUT_CHANGED', superseded: 'newer' }));
    const problems = problemsFor(scanBindings('\\acadusvalue{acc}'), snap);
    expect(problems.map((p) => p.code)).toEqual(['input_changed', 'superseded']);
  });
});

function hover(text: string, snap: EditorSnapshot): HoverModel {
  const span = scanBindings(text)[0];
  const result = span ? hoverFor(span, snap) : undefined;
  if (!result) throw new Error('no hover');
  return result;
}

describe('hoverFor (MAN-21, MAN-22, MAN-23)', () => {
  it('starts with the value and names the file it comes from', () => {
    const model = hover('\\acadusvalue{acc}', snapshot(FRESH));
    expect(model.headline).toEqual({ type: 'value', value: '0.924' });
    expect(model.content).toBe('Value from results/metrics.json');
    expect(model.provenance[0]).toBe('acc = 0.924');
  });

  it('says a value is not yet computed when its output cannot be read', () => {
    const model = hover('\\acadusvalue{acc}', snapshot(artifact({ id: 'acc', value: undefined })));
    expect(model.headline).toEqual({ type: 'pending' });
    expect(model.content).toBe('Not yet computed, run Regenerate All Stale');
  });

  it('says to check the manifest for an unknown id', () => {
    const model = hover('\\acadusvalue{nope}', snapshot());
    expect(model.headline).toEqual({ type: 'unknown' });
    expect(model.content).toBe('Unknown artifact, check manifest.yaml');
    expect(model.provenance).toEqual([]);
  });

  it('shows nothing while the project is still being read', () => {
    const span = scanBindings('\\acadusvalue{acc}')[0];
    expect(hoverFor(span as BindingSpan, EMPTY_SNAPSHOT)).toBeUndefined();
    expect(problemsFor(scanBindings('\\acadusvalue{acc}'), EMPTY_SNAPSHOT)).toEqual([]);
  });

  it('shows the provenance block of the marker tooltip and ends with the reason when stale', () => {
    const stale = artifact({ ...FRESH, reason: 'INPUT_CHANGED' });
    expect(provenanceLines(FRESH)).toEqual([
      'acc = 0.924',
      '',
      'Produced by: scripts/train.py',
      'Inputs: data/iris.csv, scripts/train.py',
      'Output: results/metrics.json',
      'Last produced at commit: abc123',
      `Produced: ${readableTime('2026-11-20T10:00:00Z')}`,
    ]);
    expect(provenanceLines(stale).slice(-2)).toEqual(['', 'Input changed']);
  });

  it('shows a produced time as a date and a commit by its short hash', () => {
    expect(readableTime('2026-11-20T10:00:00Z', 'en-GB', 'UTC')).toBe('20 Nov 2026, 10:00');
    expect(readableTime('not a date')).toBe('not a date');
    const lines = provenanceLines(
      artifact({ id: 'acc', fingerprint: { commit: '0123456789abcdef', producedAt: null } }),
    );
    expect(lines).toContain('Last produced at commit: 0123456');
  });

  it('writes unknown for a missing commit and leaves the timestamp out when there is none', () => {
    const lines = provenanceLines(
      artifact({ id: 'acc', fingerprint: { commit: null, producedAt: null } }),
    );
    expect(lines).toContain('Last produced at commit: unknown');
    expect(lines.some((l) => l.startsWith('Produced:'))).toBe(false);
  });

  it('describes a figure by its provenance only', () => {
    const model = hover(
      '% acadus:figure id=fig',
      snapshot(artifact({ id: 'fig', kind: 'figure', path: 'figures/f.pdf' })),
    );
    expect(model.headline).toEqual({ type: 'figure' });
    expect(model.provenance).toContain('Output: figures/f.pdf');
  });
});

describe('inlayHintsFor (MAN-24)', () => {
  it('puts `= value` after the closing brace of a value macro with a value', () => {
    const text = 'Accuracy was \\acadusvalue{acc}.';
    const hints = inlayHintsFor(scanBindings(text), snapshot(FRESH));
    expect(hints).toEqual([
      { offset: text.indexOf('}') + 1, label: '= 0.924', tooltip: undefined },
    ]);
  });

  it('shows nothing for unknown ids, figures, and values not yet computed', () => {
    const snap = snapshot(
      artifact({ id: 'pending' }),
      artifact({ id: 'fig', kind: 'figure', value: undefined }),
    );
    const text = '\\acadusvalue{nope} \\acadusvalue{pending}\n% acadus:figure id=fig';
    expect(inlayHintsFor(scanBindings(text), snap)).toEqual([]);
  });

  it('shortens a long value and keeps the whole one for the tooltip', () => {
    const value = 'x'.repeat(100);
    const [hint] = inlayHintsFor(
      scanBindings('\\acadusvalue{a}'),
      snapshot(artifact({ id: 'a', value })),
    );
    expect(hint?.label.length).toBeLessThan(50);
    expect(hint?.label.endsWith('…')).toBe(true);
    expect(hint?.tooltip).toBe(`a = ${value}`);
  });

  it('puts a value with a line break on one line', () => {
    const [hint] = inlayHintsFor(
      scanBindings('\\acadusvalue{a}'),
      snapshot(artifact({ id: 'a', value: 'one\n  two' })),
    );
    expect(hint?.label).toBe('= one two');
  });
});

describe('guttersFor and staleValueSpans (MAN-21, MAN-22)', () => {
  const snap = snapshot(
    FRESH,
    artifact({ id: 'f1', reason: 'INPUT_CHANGED', value: '1' }),
    artifact({ id: 'fig', kind: 'figure', reason: 'OUTPUT_MISSING' }),
  );
  const spans = scanBindings(
    '\\acadusvalue{acc} \\acadusvalue{f1} \\acadusvalue{nope}\n% acadus:figure id=fig',
  );

  it('marks fresh and stale bindings and leaves an unknown id without a marker', () => {
    expect(guttersFor(spans, snap).map((m) => [m.span.id, m.state])).toEqual([
      ['acc', 'fresh'],
      ['f1', 'stale'],
      ['fig', 'stale'],
    ]);
  });

  it('tints stale value macros only', () => {
    expect(staleValueSpans(spans, snap).map((s) => s.id)).toEqual(['f1']);
  });
});

describe('lensesFor (MAN-21, RUN-44)', () => {
  const lineOf = (text: string) => (offset: number) => text.slice(0, offset).split('\n').length - 1;

  it('offers regenerate, explain and go to producer on a stale value', () => {
    const text = 'A \\acadusvalue{acc}';
    const [lens] = lensesFor(
      scanBindings(text),
      snapshot(artifact({ id: 'acc', reason: 'INPUT_CHANGED' })),
      lineOf(text),
    );
    expect(lens?.actions.map((a) => a.type)).toEqual(['regenerate', 'explain', 'goToProducer']);
    expect(lens?.offset).toBe(2);
  });

  it('adds Use Current Outputs when the output drifted and the update when superseded', () => {
    const text = '\\acadusvalue{a}\n\\acadusvalue{b}';
    const lenses = lensesFor(
      scanBindings(text),
      snapshot(
        artifact({ id: 'a', reason: 'OUTPUT_DRIFTED', producerId: 'p1' }),
        artifact({ id: 'b', superseded: 'newer', producerId: 'p2' }),
      ),
      lineOf(text),
    );
    expect(lenses[0]?.actions.map((a) => a.type)).toEqual([
      'regenerate',
      'propagate',
      'explain',
      'goToProducer',
    ]);
    expect(lenses[1]?.actions.map((a) => a.type)).toEqual([
      'updateToLatest',
      'explain',
      'goToProducer',
    ]);
  });

  it('gives a fresh value macro no lens by default, a figure comment one, and every binding in all mode', () => {
    const text = '\\acadusvalue{acc}\n% acadus:figure id=fig';
    const snap = snapshot(FRESH, artifact({ id: 'fig', kind: 'figure', producerId: 'plot' }));
    expect(lensesFor(scanBindings(text), snap, lineOf(text)).map((l) => l.offset)).toEqual([18]);
    expect(lensesFor(scanBindings(text), snap, lineOf(text), 'all')).toHaveLength(2);
    expect(lensesFor(scanBindings(text), snap, lineOf(text), 'off')).toEqual([]);
  });

  it('gives one lens per producer and paragraph in the attention mode, one per line in all mode', () => {
    const text = '\\acadusvalue{a}\n\\acadusvalue{b}\n\n\\acadusvalue{a}';
    const snap = snapshot(
      artifact({ id: 'a', reason: 'INPUT_CHANGED' }),
      artifact({ id: 'b', reason: 'INPUT_CHANGED' }),
    );
    const paragraphOf = (offset: number) => (offset < text.indexOf('\n\n') ? 0 : 1);
    expect(
      lensesFor(scanBindings(text), snap, lineOf(text), 'attention', paragraphOf).map(
        (l) => l.offset,
      ),
    ).toEqual([0, text.lastIndexOf('\\acadusvalue')]);
    expect(lensesFor(scanBindings(text), snap, lineOf(text), 'all', paragraphOf)).toHaveLength(3);
  });

  it('shares one lens between bindings of one producer on a line, and skips unknown ids', () => {
    const text = '\\acadusvalue{a} \\acadusvalue{b} \\acadusvalue{nope}';
    const snap = snapshot(
      artifact({ id: 'a', reason: 'INPUT_CHANGED' }),
      artifact({ id: 'b', reason: 'INPUT_CHANGED' }),
    );
    expect(lensesFor(scanBindings(text), snap, lineOf(text))).toHaveLength(1);
  });
});

describe('ruleProblemsFor', () => {
  const values = (ours: string, base: string): EditorSnapshot => ({
    ...snapshot(),
    rules: {
      accepted: [],
      lookup: (id) =>
        id === 'ours' || id === 'base'
          ? { kind: 'value', raw: id === 'ours' ? ours : base, shown: '0.9' }
          : { kind: 'unknown' },
    },
  });
  const TEXT = 'Intro.\n  % acadus:holds ours > base\nWe win.\n';

  it('warns on the comment of a broken rule', () => {
    const [problem, ...more] = ruleProblemsFor(TEXT, values('0.8', '0.9'));
    expect(problem).toMatchObject({ code: 'text_rule_broken', severity: 'warning' });
    expect(TEXT.slice(problem?.start, problem?.end)).toBe('% acadus:holds ours > base');
    expect(more.map((p) => p.code)).toEqual(['text_rule_same_print']);
  });

  it('hints at a rule nobody accepted yet', () => {
    expect(ruleProblemsFor(TEXT, values('0.92', '0.9'))[0]).toMatchObject({
      code: 'text_rule_needs_review',
      severity: 'information',
    });
  });

  it('marks an invalid rule from where it goes wrong, with at least one character', () => {
    const [problem] = ruleProblemsFor('% acadus:holds ours > ) 1\nA.', values('1', '2'));
    expect(problem).toMatchObject({ code: 'text_rule_invalid', start: 22 });
    const [end] = ruleProblemsFor('% acadus:holds ours >\nA.', values('1', '2'));
    expect((end?.end ?? 0) - (end?.start ?? 0)).toBe(1);
  });

  it('says nothing before the model is ready', () => {
    expect(ruleProblemsFor(TEXT, { ...values('0.8', '0.9'), ready: false })).toEqual([]);
  });
});
