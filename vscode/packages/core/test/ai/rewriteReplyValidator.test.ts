import { describe, expect, it } from 'vitest';
import { AnchorProtector, RewriteReplyValidator, SubstitutionBackend } from '../../src/ai';

describe('RewriteReplyValidatorTest', () => {
  it('accepts a reply that omits the literal new value when the old value was macro-masked', () => {
    // \acadusvalue{acc} was masked to «P1» before the model saw it
    const outcome = RewriteReplyValidator.validate(
      'The model achieves a test accuracy of «P1», suggesting weaker generalization.',
      'The model achieves a test accuracy of «P1», confirming strong generalization.',
      '0.93',
      '0.27',
    );
    expect(outcome.kind).toBe('proposed');
  });

  it('degrades a reply that omits the new value when the old value was a literal inline number', () => {
    const outcome = RewriteReplyValidator.validate(
      'The model achieves strong accuracy.',
      'The model achieves an accuracy of 0.93.',
      '0.93',
      '0.27',
    );
    expect(outcome).toMatchObject({ kind: 'degraded', reason: 'model omitted the new value' });
  });

  it('accepts a reply that restates a literal inline number', () => {
    const outcome = RewriteReplyValidator.validate(
      'The model achieves an accuracy of 0.27.',
      'The model achieves an accuracy of 0.93.',
      '0.93',
      '0.27',
    );
    expect(outcome).toEqual({
      kind: 'proposed',
      sentence: 'The model achieves an accuracy of 0.27.',
    });
  });

  it('degrades a reply that drops a LaTeX-style placeholder', () => {
    const outcome = RewriteReplyValidator.validate(
      'The model achieves weaker generalization.',
      'The model achieves an accuracy of «P1», confirming strong generalization.',
      '0.93',
      '0.27',
    );
    expect(outcome).toMatchObject({ kind: 'degraded', reason: 'model dropped sentinels: «P1»' });
  });

  it('degrades a reply that drops an anchor-style placeholder', () => {
    const outcome = RewriteReplyValidator.validate(
      'The model achieves weaker generalization.',
      'The model achieves an accuracy of ⟦A0⟧, confirming strong generalization.',
      '0.93',
      '0.27',
    );
    expect(outcome.kind).toBe('degraded');
  });

  it('degrades an empty reply', () => {
    for (const reply of ['   ', '', null, undefined, '""', '```\n```']) {
      const outcome = RewriteReplyValidator.validate(
        reply,
        'The model achieves an accuracy of «P1».',
        '0.93',
        '0.27',
      );
      expect(outcome, String(reply)).toMatchObject({
        kind: 'degraded',
        reason: 'model returned empty reply',
      });
    }
  });

  it('degrade fallback substitutes the literal old value when present', () => {
    const outcome = RewriteReplyValidator.degrade(
      'The model achieves an accuracy of 0.93.',
      '0.93',
      '0.27',
      'test',
    );
    expect(outcome).toEqual({
      kind: 'degraded',
      sentence: 'The model achieves an accuracy of 0.27.',
      reason: 'test',
    });
  });

  it('degrade fallback is a no-op when the old value is masked away', () => {
    const sentence = 'The model achieves an accuracy of «P1».';
    expect(RewriteReplyValidator.degrade(sentence, '0.93', '0.27', 'test')).toMatchObject({
      sentence,
    });
  });

  describe('RWR-06 acceptance and edge cases', () => {
    it('accepts a fenced reply, trimmed', () => {
      expect(
        RewriteReplyValidator.validate(
          '```text\nThe score is 0.91.\n```',
          'The score is 0.80.',
          '0.80',
          '0.91',
        ),
      ).toEqual({ kind: 'proposed', sentence: 'The score is 0.91.' });
    });

    it('removes one pair of surrounding quotes and a fence without a language', () => {
      expect(RewriteReplyValidator.validate('"New 5."', 'Old 4.', '4', '5')).toEqual({
        kind: 'proposed',
        sentence: 'New 5.',
      });
      expect(RewriteReplyValidator.validate('```\nNew 5.\n```', 'Old 4.', '4', '5')).toEqual({
        kind: 'proposed',
        sentence: 'New 5.',
      });
    });

    it('lists every dropped sentinel in order of appearance, joined by a comma and a space', () => {
      const outcome = RewriteReplyValidator.validate(
        'Nothing left.',
        '«P2» and ⟦A0⟧ and «P1» and «P2»',
        'zzz',
        'yyy',
      );
      expect(outcome).toMatchObject({ reason: 'model dropped sentinels: «P2», ⟦A0⟧, «P1»' });
    });

    it('a reply may have more sentinels than the input', () => {
      expect(RewriteReplyValidator.validate('«P1» and «P9»', '«P1»', 'zzz', 'yyy')).toMatchObject({
        kind: 'proposed',
      });
    });

    it('treats the values literally, with regular expression and dollar characters', () => {
      expect(RewriteReplyValidator.degrade('cost $1.50 (a+b)', '(a+b)', '$&', 'r')).toMatchObject({
        sentence: 'cost $1.50 $&',
      });
      expect(RewriteReplyValidator.validate('now $&.', 'was (a+b).', '(a+b)', '$&')).toMatchObject({
        kind: 'proposed',
      });
    });

    it('replaces only the first occurrence', () => {
      expect(RewriteReplyValidator.degrade('1 and 1', '1', '2', 'r')).toMatchObject({
        sentence: '2 and 1',
      });
    });

    it('unicode text passes through', () => {
      expect(
        RewriteReplyValidator.validate('Genauigkeit 项目 0,95', 'Genauigkeit 0,93', '0,93', '0,95'),
      ).toEqual({ kind: 'proposed', sentence: 'Genauigkeit 项目 0,95' });
    });
  });
});

describe('a reply that fails validation falls back to substitution (FIXED, PORT_NOTES)', () => {
  const masked = 'Accuracy is «P1» at 92% on ⟦A0⟧.';

  it('a dropped sentinel keeps the substituted value in the masked text', () => {
    expect(RewriteReplyValidator.validate('Accuracy is 95% now.', masked, '92%', '95%')).toEqual({
      kind: 'degraded',
      sentence: 'Accuracy is «P1» at 95% on ⟦A0⟧.',
      reason: 'model dropped sentinels: «P1», ⟦A0⟧',
    });
  });

  it('an empty reply substitutes the value', () => {
    expect(RewriteReplyValidator.validate('  ', masked, '92%', '95%')).toEqual({
      kind: 'degraded',
      sentence: 'Accuracy is «P1» at 95% on ⟦A0⟧.',
      reason: 'model returned empty reply',
    });
  });

  it('a reply without the new value substitutes the value', () => {
    expect(
      RewriteReplyValidator.validate('Accuracy is «P1» and ⟦A0⟧.', masked, '92%', '95%'),
    ).toEqual({
      kind: 'degraded',
      sentence: 'Accuracy is «P1» at 95% on ⟦A0⟧.',
      reason: 'model omitted the new value',
    });
  });

  it('a macro-masked value has nothing to substitute, so the masked text stays as it is', () => {
    expect(RewriteReplyValidator.validate('', 'Accuracy is «P1».', '0.93', '0.27')).toEqual({
      kind: 'degraded',
      sentence: 'Accuracy is «P1».',
      reason: 'model returned empty reply',
    });
  });
});

describe('SubstitutionBackend (AiRewriteFallbackTest basics)', () => {
  const backend = new SubstitutionBackend();
  it('replaces the first occurrence and is always available', async () => {
    expect(await backend.isAvailable()).toBe(true);
    expect(
      await backend.propose({ maskedSentence: 'a 1 b 1', oldValue: '1', newValue: '2' }),
    ).toEqual({ kind: 'proposed', sentence: 'a 2 b 1' });
  });
});

describe('AnchorProtector (MAN-20)', () => {
  it('masks the anchors and restores them byte for byte', () => {
    const text = 'a <!--acadus:value id=x-->1<!--/acadus:value--> b';
    const protectedText = AnchorProtector.protect(text);
    expect(protectedText.masked).toBe('a ⟦A0⟧1⟦A1⟧ b');
    expect(protectedText.spans).toEqual(['<!--acadus:value id=x-->', '<!--/acadus:value-->']);
    expect(AnchorProtector.restore(protectedText.masked, protectedText.spans)).toBe(text);
  });

  it('finds nothing in a LaTeX paragraph', () => {
    const text = 'We get \\acadusvalue{acc} on $x$ <!-- a normal comment -->.';
    expect(AnchorProtector.protect(text)).toEqual({ masked: text, spans: [] });
  });

  it('allows spaces inside the comment and a closing marker', () => {
    const protectedText = AnchorProtector.protect('<!-- acadus:a -->x<!--  /acadus:a -->');
    expect(protectedText.masked).toBe('⟦A0⟧x⟦A1⟧');
  });

  it('restoring text where the model dropped a sentinel leaves the rest alone', () => {
    expect(AnchorProtector.restore('only ⟦A1⟧', ['<!--acadus:a-->', '<!--/acadus:a-->'])).toBe(
      'only <!--/acadus:a-->',
    );
  });

  it('inserts the originals literally, whatever characters they hold', () => {
    expect(AnchorProtector.restore('⟦A0⟧', ['<!--acadus:$&$1-->'])).toBe('<!--acadus:$&$1-->');
  });

  it('handles more than ten anchors without confusing A1 and A10', () => {
    const text = Array.from({ length: 12 }, (_, i) => `<!--acadus:${i}-->`).join(' ');
    const protectedText = AnchorProtector.protect(text);
    expect(AnchorProtector.restore(protectedText.masked, protectedText.spans)).toBe(text);
  });
});
