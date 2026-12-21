import { describe, expect, it } from 'vitest';
import { AiRewriteServiceKey, LatexRewriteProtectorKey } from '../../src/contracts';
import { registerAiServices } from '../../src/ai';
import { LaTeXRewriteProtector } from '../../src/latex';
import { createAgentTestWorkspace } from '../../src/testing';
import { registerLatexServices } from '../../src/latex';
import { latexWorkspace } from './helpers';

const values = (spans: ReadonlyMap<string, string>) => [...spans.values()];

describe('LaTeXRewriteProtectorTest (ported)', () => {
  it('testInlineMathProtected', () => {
    const result = LaTeXRewriteProtector.protect(
      'The loss converges to $\\epsilon = 0.05$ after 20 epochs with accuracy 92.40%.',
    );
    expect(result.isFullyMath).toBe(false);
    expect(result.masked).not.toContain('$\\epsilon');
    expect(result.masked).toContain('«P');
    expect(values(result.spans).some((s) => s.includes('\\epsilon'))).toBe(true);
  });

  it('testDisplayMathBracketProtected', () => {
    const result = LaTeXRewriteProtector.protect(
      'We minimize \\[L = \\sum_i \\ell(y_i, \\hat{y}_i)\\] with accuracy 92.40%.',
    );
    expect(result.masked).not.toContain('\\sum');
    expect(values(result.spans).some((s) => s.includes('\\sum'))).toBe(true);
  });

  it('testParenMathProtected', () => {
    const result = LaTeXRewriteProtector.protect(
      'The value \\(x^2 + y^2\\) is minimized with accuracy 92.40%.',
    );
    expect(result.masked).not.toContain('x^2');
    expect(values(result.spans).some((s) => s.includes('x^2'))).toBe(true);
  });

  it('testCiteProtected', () => {
    const result = LaTeXRewriteProtector.protect(
      'As shown by \\cite{smith2024}, the accuracy is 92.40%.',
    );
    expect(result.masked).not.toContain('\\cite{smith2024}');
    expect(values(result.spans)).toContain('\\cite{smith2024}');
  });

  it('testParenciteProtected', () => {
    const result = LaTeXRewriteProtector.protect(
      'The method \\parencite[p.~42]{jones2023} achieves 92.40%.',
    );
    expect(result.masked).not.toContain('\\parencite');
    expect(values(result.spans).some((s) => s.includes('jones2023'))).toBe(true);
  });

  it('testRefProtected', () => {
    const result = LaTeXRewriteProtector.protect(
      'As shown in Figure~\\ref{fig:loss}, accuracy is 92.40%.',
    );
    expect(result.masked).not.toContain('\\ref{fig:loss}');
    expect(values(result.spans).some((s) => s.includes('\\ref{fig:loss}'))).toBe(true);
  });

  it('testCrefProtected', () => {
    const result = LaTeXRewriteProtector.protect('\\Cref{tab:results} shows accuracy of 92.40%.');
    expect(result.masked).not.toContain('\\Cref');
    expect(values(result.spans).some((s) => s.includes('\\Cref{tab:results}'))).toBe(true);
  });

  it('testAcadusValueMacroProtected', () => {
    const result = LaTeXRewriteProtector.protect(
      'The accuracy is \\acadusvalue{acc} on the test set.',
    );
    expect(result.masked).not.toContain('\\acadusvalue');
    expect(values(result.spans).some((s) => s.includes('\\acadusvalue{acc}'))).toBe(true);
  });

  it('testGenericCommandProtected', () => {
    const result = LaTeXRewriteProtector.protect('The \\textbf{best} accuracy is 92.40%.');
    expect(result.masked).not.toContain('\\textbf{best}');
    expect(values(result.spans).some((s) => s.includes('\\textbf{best}'))).toBe(true);
  });

  it('testRestoreReconstructsOriginal', () => {
    const sentence = 'As \\cite{smith2024} shows, $x = 0.5$ and accuracy is 92.40%.';
    const protectedText = LaTeXRewriteProtector.protect(sentence);
    expect(LaTeXRewriteProtector.restore(protectedText.masked, protectedText.spans)).toBe(sentence);
  });

  it('testRestoreAfterRewrite', () => {
    const protectedText = LaTeXRewriteProtector.protect(
      'The accuracy was \\cite{smith2024} reported as 92.40%.',
    );
    const rewritten = protectedText.masked.replace('92.40%', '93.85%');
    const restored = LaTeXRewriteProtector.restore(rewritten, protectedText.spans);
    expect(restored).toContain('93.85%');
    expect(restored).toContain('\\cite{smith2024}');
    expect(restored).not.toContain('«P');
  });

  it('testFullyMathSentenceDetected', () => {
    for (const sentence of ['$E = mc^2$', '\\[x^2 + y^2 = r^2\\]', '\\(a + b = c\\)']) {
      expect(LaTeXRewriteProtector.protect(sentence).isFullyMath, sentence).toBe(true);
    }
  });

  it('testNonMathSentenceNotFullyMath', () => {
    const result = LaTeXRewriteProtector.protect('The accuracy is 92.40% on the test set.');
    expect(result.isFullyMath).toBe(false);
    expect(result.spans.size).toBe(0);
  });

  it('testMultipleProtectedSpans', () => {
    const result = LaTeXRewriteProtector.protect(
      'In \\cite{a2024}, $x > 0$ implies \\ref{eq:1} gives 92.40%.',
    );
    expect(result.spans.size).toBeGreaterThanOrEqual(3);
    expect(result.masked).not.toContain('\\cite');
    expect(result.masked).not.toContain('$x');
    expect(result.masked).not.toContain('\\ref');
    expect(result.masked).toContain('92.40%');
  });

  it('testMathEnvironmentProtected', () => {
    const result = LaTeXRewriteProtector.protect(
      'We have \\begin{equation}E = mc^2\\end{equation} and accuracy 92.40%.',
    );
    expect(result.masked).not.toContain('\\begin{equation}');
    expect(result.masked).not.toContain('E = mc^2');
    expect(result.masked).toContain('92.40%');
  });
});

describe('MAN-19 details', () => {
  it('masks the four protected spans of one sentence and restores it byte for byte', () => {
    const sentence = 'The \\emph{key} result $x$ is \\acadusvalue{acc} \\cite{a}.';
    const result = LaTeXRewriteProtector.protect(sentence);
    expect(result.spans.size).toBe(4);
    // `$x$`, `\cite{a}`, `\acadusvalue{acc}` and `\emph{key}` (MAN-19 says five; the sentence holds four).
    expect(LaTeXRewriteProtector.restore(result.masked, result.spans)).toBe(sentence);
  });

  it('numbers placeholders in pattern order, not text order', () => {
    const result = LaTeXRewriteProtector.protect('See \\ref{a} then $x$ and \\cite{b}.');
    // inline math first (P1), then cite (P2), then ref (P3)
    expect(result.masked).toBe('See «P3» then «P1» and «P2».');
    expect([...result.spans.keys()]).toEqual(['«P1»', '«P2»', '«P3»']);
  });

  it('keeps an escaped dollar and a double dollar out of inline math', () => {
    expect(LaTeXRewriteProtector.protect('It costs \\$5 and \\$6.').spans.size).toBe(0);
    expect(LaTeXRewriteProtector.protect('Display $$x$$ here').spans.has('«P1»')).toBe(true);
  });

  it('display environments with a star are masked, and a whole-text environment is fully math', () => {
    const text = '\\begin{align*}a&=b\\end{align*}';
    expect(LaTeXRewriteProtector.protect(text).isFullyMath).toBe(true);
    const mixed = LaTeXRewriteProtector.protect(`Intro ${text} outro.`);
    expect(mixed.isFullyMath).toBe(false);
    expect(mixed.masked).toBe('Intro «P1» outro.');
  });

  it('a dollar sign inside a protected span survives restore (no replacement patterns)', () => {
    const sentence = 'Cost $5 + $6$ ok';
    const result = LaTeXRewriteProtector.protect(sentence);
    expect(LaTeXRewriteProtector.restore(result.masked, result.spans)).toBe(sentence);
    const text = 'A $\\$1$ B';
    const r2 = LaTeXRewriteProtector.protect(text);
    expect(LaTeXRewriteProtector.restore(r2.masked, r2.spans)).toBe(text);
  });

  it('restores a command whose argument holds a masked value macro', () => {
    const text =
      '\\caption{Training loss over \\acadusvalue{max_epochs} epochs.}\n  \\label{fig:loss}';
    const masked = LaTeXRewriteProtector.protect(text);
    expect(LaTeXRewriteProtector.restore(masked.masked, masked.spans)).toBe(text);
  });

  it('an empty text is not math and has no spans', () => {
    const result = LaTeXRewriteProtector.protect('');
    expect(result).toMatchObject({ masked: '', isFullyMath: false });
    expect(result.spans.size).toBe(0);
  });

  it('works on CRLF text and multi-line math', () => {
    const sentence = 'Line one\r\n\\[a\r\n+b\\]\r\nend \\cite{x}';
    const result = LaTeXRewriteProtector.protect(sentence);
    expect(result.masked).toBe('Line one\r\n«P1»\r\nend «P2»');
    expect(LaTeXRewriteProtector.restore(result.masked, result.spans)).toBe(sentence);
  });
});

describe('the LatexRewriteProtector port', () => {
  it('is registered with the LaTeX services under the key the rewrite service reads', () => {
    const { workspace } = latexWorkspace();
    const protector = workspace.get(LatexRewriteProtectorKey);
    expect(protector).toBe(LaTeXRewriteProtector);
    const result = protector.protect('See \\ref{a} and $x$.');
    expect(result.masked).toBe('See «P2» and «P1».');
    expect(protector.restore(result.masked, result.spans)).toBe('See \\ref{a} and $x$.');
  });
});

describe('LaTeXRewriteProtectorTest with the real AI rewrite service (ported)', () => {
  // This test exercises LaTeX masking around a rewrite, not backend selection: pin `none` so that no
  // agent runs.
  async function service() {
    const env = createAgentTestWorkspace({
      registrations: [registerLatexServices, registerAiServices],
    });
    await env.platform.settings.update('acadus.ai.backend', 'none', 'user');
    return env.workspace.get(AiRewriteServiceKey);
  }

  it('testAiRewriteWithLaTeXProtection', async () => {
    const result = await (
      await service()
    ).proposeRewrite({
      sentence: 'As \\cite{smith2024} reports, accuracy is 92.40%.',
      oldValue: '92.40%',
      newValue: '93.85%',
      isLaTeX: true,
    });
    expect(result).toContain('93.85%');
    expect(result).toContain('\\cite{smith2024}');
    expect(result).not.toContain('92.40%');
  });

  it('testAiRewriteSkipsFullMathSentence', async () => {
    expect(
      await (
        await service()
      ).proposeRewrite({
        sentence: '$x = 92.40$',
        oldValue: '92.40',
        newValue: '93.85',
        isLaTeX: true,
      }),
    ).toBe('$x = 93.85$');
  });
});

describe('restore of nested spans', () => {
  it('restores a macro inside a command that was masked after it', () => {
    const sentence = 'We searched \\textbf{\\acadusvalue{n_configs}} configurations.';
    const masked = LaTeXRewriteProtector.protect(sentence);
    expect(masked.masked).toBe('We searched «P2» configurations.');
    expect(LaTeXRewriteProtector.restore(masked.masked, masked.spans)).toBe(sentence);
  });
});
