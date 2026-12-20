package com.jetbrains.acadus

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.engine.latex.LaTeXBindingParser
import com.jetbrains.acadus.model.ArtifactKind

class LaTeXBindingParserTest : BasePlatformTestCase() {

    fun testFigureCommentBinding() {
        val parser = LaTeXBindingParser(project)
        val content = """
            \begin{figure}
            % acadus:figure id=fig_loss
            \includegraphics{figures/loss.pdf}
            \caption{Training loss}
            \end{figure}
        """.trimIndent()

        val result = parser.parseContent(content, "paper/main.tex")

        assertEquals(0, result.problems.size)
        assertEquals(1, result.bindings.size)

        val binding = result.bindings[0]
        assertEquals("fig_loss", binding.artifactId)
        assertEquals(ArtifactKind.FIGURE, binding.kind)

        val boundText = content.substring(binding.startOffset, binding.endOffset)
        assertTrue("Should include comment", boundText.contains("% acadus:figure"))
        assertTrue("Should include includegraphics", boundText.contains("\\includegraphics"))
    }

    fun testFigureCommentWithOptionalArgs() {
        val parser = LaTeXBindingParser(project)
        val content = """
            % acadus:figure id=fig_loss
            \includegraphics[width=0.8\textwidth]{figures/loss.pdf}
        """.trimIndent()

        val result = parser.parseContent(content, "paper/main.tex")

        assertEquals(1, result.bindings.size)
        assertEquals("fig_loss", result.bindings[0].artifactId)
    }

    fun testFigureOptionalArgKeyBinding() {
        val parser = LaTeXBindingParser(project)
        val content = """
            \includegraphics[width=0.8\textwidth,acadus=fig_loss]{figures/loss.pdf}
        """.trimIndent()

        val result = parser.parseContent(content, "paper/main.tex")

        assertEquals(1, result.bindings.size)
        assertEquals("fig_loss", result.bindings[0].artifactId)
        assertEquals(ArtifactKind.FIGURE, result.bindings[0].kind)
    }

    fun testValueMacroBinding() {
        val parser = LaTeXBindingParser(project)
        val content = """
            The model achieved an accuracy of \acadusvalue{acc} on the held-out set.
        """.trimIndent()

        val result = parser.parseContent(content, "paper/main.tex")

        assertEquals(1, result.bindings.size)
        assertEquals("acc", result.bindings[0].artifactId)
        assertEquals(ArtifactKind.VALUE, result.bindings[0].kind)
        assertNull(result.bindings[0].renderedText)
    }

    fun testMultipleValueMacros() {
        val parser = LaTeXBindingParser(project)
        val content = """
            Accuracy is \acadusvalue{acc} and F1 is \acadusvalue{f1}.
        """.trimIndent()

        val result = parser.parseContent(content, "paper/main.tex")

        assertEquals(2, result.bindings.size)
        assertEquals("acc", result.bindings[0].artifactId)
        assertEquals("f1", result.bindings[1].artifactId)
    }

    fun testMixedFigureAndValueBindings() {
        val parser = LaTeXBindingParser(project)
        val content = """
            \begin{figure}
            % acadus:figure id=fig_loss
            \includegraphics{figures/loss.pdf}
            \caption{Training loss}
            \end{figure}

            The accuracy is \acadusvalue{acc} on the test set.
        """.trimIndent()

        val result = parser.parseContent(content, "paper/main.tex")

        assertEquals(2, result.bindings.size)

        val fig = result.bindings.first { it.kind == ArtifactKind.FIGURE }
        assertEquals("fig_loss", fig.artifactId)

        val value = result.bindings.first { it.kind == ArtifactKind.VALUE }
        assertEquals("acc", value.artifactId)
    }

    fun testVerbatimRegionsSkipped() {
        val parser = LaTeXBindingParser(project)
        val content = """
            \begin{verbatim}
            % acadus:figure id=should_not_match
            \includegraphics{fake.pdf}
            \acadusvalue{should_not_match}
            \end{verbatim}

            Real binding: \acadusvalue{acc}
        """.trimIndent()

        val result = parser.parseContent(content, "paper/main.tex")

        assertEquals(1, result.bindings.size)
        assertEquals("acc", result.bindings[0].artifactId)
    }

    fun testCommentOnlyLineIsBinding() {
        val parser = LaTeXBindingParser(project)
        val content = """
            % acadus:figure id=fig_loss
            \includegraphics{figures/loss.pdf}
        """.trimIndent()

        val result = parser.parseContent(content, "paper/main.tex")

        assertEquals(1, result.bindings.size)
        assertEquals("fig_loss", result.bindings[0].artifactId)
    }

    fun testFigureCommentWithNoIncludegraphicsIsIgnored() {
        val parser = LaTeXBindingParser(project)
        val content = """
            % acadus:figure id=fig_loss
            Some text but no includegraphics
        """.trimIndent()

        val result = parser.parseContent(content, "paper/main.tex")

        assertEquals(0, result.bindings.size)
    }

    fun testNoBindingsInPlainLatex() {
        val parser = LaTeXBindingParser(project)
        val content = """
            \documentclass{article}
            \begin{document}
            Hello world.
            \end{document}
        """.trimIndent()

        val result = parser.parseContent(content, "paper/main.tex")

        assertEquals(0, result.bindings.size)
        assertEquals(0, result.problems.size)
    }

    fun testMultiFileBindings() {
        myFixture.addFileToProject("paper/main.tex", """
            \documentclass{article}
            \usepackage{acadus}
            \begin{document}
            \input{paper/sections/results}
            \end{document}
        """.trimIndent())
        myFixture.addFileToProject("paper/sections/results.tex", """
            \section{Results}
            % acadus:figure id=fig_loss
            \includegraphics{figures/loss.pdf}

            The accuracy is \acadusvalue{acc}.
        """.trimIndent())

        val parser = LaTeXBindingParser(project)
        val result = parser.parseAll()

        val valueBindings = result.bindings.filter { it.kind == ArtifactKind.VALUE }
        val figureBindings = result.bindings.filter { it.kind == ArtifactKind.FIGURE }

        assertTrue("Should find figure binding", figureBindings.isNotEmpty())
        assertTrue("Should find value binding", valueBindings.isNotEmpty())
        assertEquals("fig_loss", figureBindings[0].artifactId)
        assertEquals("acc", valueBindings[0].artifactId)
        assertTrue("Value binding from included file",
            valueBindings[0].manuscriptPath.contains("results.tex"))
    }

    fun testGeneratedValuesFilePopulatesRenderedText() {
        myFixture.addFileToProject("paper/main.tex",
            "The accuracy is \\acadusvalue{acc}.\n")
        myFixture.addFileToProject("acadus-values.tex",
            "\\expandafter\\def\\csname acadus@acc\\endcsname{93.85\\%}\n")

        val parser = LaTeXBindingParser(project)
        val result = parser.parseAll()

        val valueBindings = result.bindings.filter { it.kind == ArtifactKind.VALUE }
        assertEquals(1, valueBindings.size)
        assertEquals("acc", valueBindings[0].artifactId)
        assertEquals("93.85%", valueBindings[0].renderedText)
    }

    fun testGeneratedValuesFileFollowsTheConfiguredPath() {
        val settings = com.jetbrains.acadus.settings.AcadusProjectSettings.getInstance(project)
        val previous = settings.state.generatedValuesPath
        settings.state.generatedValuesPath = "paper/generated/values.tex"
        try {
            myFixture.addFileToProject("paper/main.tex", "The accuracy is \\acadusvalue{acc}.\n")
            // A stale file at the default location must not be read instead.
            myFixture.addFileToProject("acadus-values.tex", "\\expandafter\\def\\csname acadus@acc\\endcsname{1.00}\n")
            myFixture.addFileToProject("paper/generated/values.tex", "\\expandafter\\def\\csname acadus@acc\\endcsname{0.42}\n")

            val binding = LaTeXBindingParser(project).parseAll().bindings.single { it.kind == ArtifactKind.VALUE }
            assertEquals("0.42", binding.renderedText)
        } finally {
            settings.state.generatedValuesPath = previous
        }
    }

    fun testParseGeneratedValuesContentCsname() {
        val parser = LaTeXBindingParser(project)
        val content = """
            \expandafter\def\csname acadus@acc\endcsname{92.40\%}
            \expandafter\def\csname acadus@f1\endcsname{0.924}
        """.trimIndent()

        val values = parser.parseGeneratedValuesContent(content)

        assertEquals("92.40\\%", values["acc"])
        assertEquals("0.924", values["f1"])
    }

    fun testParseGeneratedValuesContentNewcommand() {
        val parser = LaTeXBindingParser(project)
        val content = """
            \newcommand{\acadusAcc}{93.85\%}
            \newcommand{\acadusLoss}{0.150}
        """.trimIndent()

        val values = parser.parseGeneratedValuesContent(content)

        assertEquals("93.85\\%", values["acc"])
        assertEquals("0.150", values["loss"])
    }

    fun testOptArgBindingDoesNotDuplicateCommentBinding() {
        val parser = LaTeXBindingParser(project)
        val content = """
            % acadus:figure id=fig_loss
            \includegraphics[width=0.8\textwidth,acadus=fig_loss]{figures/loss.pdf}
        """.trimIndent()

        val result = parser.parseContent(content, "paper/main.tex")

        assertEquals("Should not duplicate when both comment and opt-arg present",
            1, result.bindings.size)
    }

    fun testValueMacroOffsets() {
        val parser = LaTeXBindingParser(project)
        val content = "The accuracy is \\acadusvalue{acc} on the test set."

        val result = parser.parseContent(content, "test.tex")

        assertEquals(1, result.bindings.size)
        val binding = result.bindings[0]
        val extracted = content.substring(binding.startOffset, binding.endOffset)
        assertEquals("\\acadusvalue{acc}", extracted)
    }
}
