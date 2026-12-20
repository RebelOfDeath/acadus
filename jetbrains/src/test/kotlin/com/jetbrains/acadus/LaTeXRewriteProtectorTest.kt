package com.jetbrains.acadus

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.adapters.AiRewriteService
import com.jetbrains.acadus.engine.latex.LaTeXRewriteProtector
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.AiBackend

class LaTeXRewriteProtectorTest : BasePlatformTestCase() {

    private var previousBackend: AiBackend = AiBackend.CLAUDE_CLI

    override fun setUp() {
        super.setUp()
        // This test exercises LaTeX masking around a rewrite, not AI backend selection -- pin
        // NONE so it doesn't shell out to a real `claude` CLI on machines that have one on PATH.
        val state = AcadusSettings.getInstance().state
        previousBackend = state.aiBackend
        state.aiBackend = AiBackend.NONE
    }

    override fun tearDown() {
        try {
            AcadusSettings.getInstance().state.aiBackend = previousBackend
        } finally {
            super.tearDown()
        }
    }

    fun testInlineMathProtected() {
        val sentence = "The loss converges to \$\\epsilon = 0.05\$ after 20 epochs with accuracy 92.40%."
        val result = LaTeXRewriteProtector.protect(sentence)

        assertFalse(result.isFullyMath)
        assertFalse("Masked should not contain dollar math", result.masked.contains("\$\\epsilon"))
        assertTrue("Masked should contain placeholder", result.masked.contains("«P"))
        assertTrue("Original should be in spans", result.spans.values.any { it.contains("\\epsilon") })
    }

    fun testDisplayMathBracketProtected() {
        val sentence = "We minimize \\[L = \\sum_i \\ell(y_i, \\hat{y}_i)\\] with accuracy 92.40%."
        val result = LaTeXRewriteProtector.protect(sentence)

        assertFalse(result.masked.contains("\\sum"))
        assertTrue(result.spans.values.any { it.contains("\\sum") })
    }

    fun testParenMathProtected() {
        val sentence = "The value \\(x^2 + y^2\\) is minimized with accuracy 92.40%."
        val result = LaTeXRewriteProtector.protect(sentence)

        assertFalse(result.masked.contains("x^2"))
        assertTrue(result.spans.values.any { it.contains("x^2") })
    }

    fun testCiteProtected() {
        val sentence = "As shown by \\cite{smith2024}, the accuracy is 92.40%."
        val result = LaTeXRewriteProtector.protect(sentence)

        assertFalse("Citation should be masked", result.masked.contains("\\cite{smith2024}"))
        assertTrue(result.spans.values.any { it == "\\cite{smith2024}" })
    }

    fun testParenciteProtected() {
        val sentence = "The method \\parencite[p.~42]{jones2023} achieves 92.40%."
        val result = LaTeXRewriteProtector.protect(sentence)

        assertFalse(result.masked.contains("\\parencite"))
        assertTrue(result.spans.values.any { it.contains("jones2023") })
    }

    fun testRefProtected() {
        val sentence = "As shown in Figure~\\ref{fig:loss}, accuracy is 92.40%."
        val result = LaTeXRewriteProtector.protect(sentence)

        assertFalse(result.masked.contains("\\ref{fig:loss}"))
        assertTrue(result.spans.values.any { it.contains("\\ref{fig:loss}") })
    }

    fun testCrefProtected() {
        val sentence = "\\Cref{tab:results} shows accuracy of 92.40%."
        val result = LaTeXRewriteProtector.protect(sentence)

        assertFalse(result.masked.contains("\\Cref"))
        assertTrue(result.spans.values.any { it.contains("\\Cref{tab:results}") })
    }

    fun testAcadusValueMacroProtected() {
        val sentence = "The accuracy is \\acadusvalue{acc} on the test set."
        val result = LaTeXRewriteProtector.protect(sentence)

        assertFalse(result.masked.contains("\\acadusvalue"))
        assertTrue(result.spans.values.any { it.contains("\\acadusvalue{acc}") })
    }

    fun testGenericCommandProtected() {
        val sentence = "The \\textbf{best} accuracy is 92.40%."
        val result = LaTeXRewriteProtector.protect(sentence)

        assertFalse(result.masked.contains("\\textbf{best}"))
        assertTrue(result.spans.values.any { it.contains("\\textbf{best}") })
    }

    fun testRestoreReconstructsOriginal() {
        val sentence = "As \\cite{smith2024} shows, \$x = 0.5\$ and accuracy is 92.40%."
        val protected = LaTeXRewriteProtector.protect(sentence)
        val restored = LaTeXRewriteProtector.restore(protected.masked, protected.spans)

        assertEquals(sentence, restored)
    }

    fun testRestoreAfterRewrite() {
        val sentence = "The accuracy was \\cite{smith2024} reported as 92.40%."
        val protected = LaTeXRewriteProtector.protect(sentence)

        val rewritten = protected.masked.replace("92.40%", "93.85%")
        val restored = LaTeXRewriteProtector.restore(rewritten, protected.spans)

        assertTrue("Should contain new value", restored.contains("93.85%"))
        assertTrue("Should restore citation", restored.contains("\\cite{smith2024}"))
        assertFalse("Should not contain placeholder", restored.contains("«P"))
    }

    fun testFullyMathSentenceDetected() {
        val mathSentences = listOf(
            "\$E = mc^2\$",
            "\\[x^2 + y^2 = r^2\\]",
            "\\(a + b = c\\)"
        )

        for (sentence in mathSentences) {
            val result = LaTeXRewriteProtector.protect(sentence)
            assertTrue("'$sentence' should be detected as fully math", result.isFullyMath)
        }
    }

    fun testNonMathSentenceNotFullyMath() {
        val sentence = "The accuracy is 92.40% on the test set."
        val result = LaTeXRewriteProtector.protect(sentence)

        assertFalse(result.isFullyMath)
        assertEquals(0, result.spans.size)
    }

    fun testMultipleProtectedSpans() {
        val sentence = "In \\cite{a2024}, \$x > 0\$ implies \\ref{eq:1} gives 92.40%."
        val protected = LaTeXRewriteProtector.protect(sentence)

        assertTrue("Should have multiple spans", protected.spans.size >= 3)
        assertFalse(protected.masked.contains("\\cite"))
        assertFalse(protected.masked.contains("\$x"))
        assertFalse(protected.masked.contains("\\ref"))
        assertTrue(protected.masked.contains("92.40%"))
    }

    fun testMathEnvironmentProtected() {
        val sentence = "We have \\begin{equation}E = mc^2\\end{equation} and accuracy 92.40%."
        val result = LaTeXRewriteProtector.protect(sentence)

        assertFalse(result.masked.contains("\\begin{equation}"))
        assertFalse(result.masked.contains("E = mc^2"))
        assertTrue(result.masked.contains("92.40%"))
    }

    fun testAiRewriteWithLaTeXProtection() {
        val service = AiRewriteService(project)
        val sentence = "As \\cite{smith2024} reports, accuracy is 92.40%."
        val result = service.proposeRewrite(sentence, "92.40%", "93.85%", isLaTeX = true)

        assertTrue("Should contain new value", result.contains("93.85%"))
        assertTrue("Should preserve citation", result.contains("\\cite{smith2024}"))
        assertFalse("Should not contain old value", result.contains("92.40%"))
    }

    fun testAiRewriteSkipsFullMathSentence() {
        val service = AiRewriteService(project)
        val sentence = "\$x = 92.40\$"
        val result = service.proposeRewrite(sentence, "92.40", "93.85", isLaTeX = true)

        assertEquals("\$x = 93.85\$", result)
    }
}
