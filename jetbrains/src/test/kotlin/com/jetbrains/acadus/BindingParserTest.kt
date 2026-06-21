package com.jetbrains.acadus

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.engine.ManuscriptBindingParser
import com.jetbrains.acadus.model.ArtifactKind

class BindingParserTest : BasePlatformTestCase() {

    override fun getTestDataPath() = "src/test/testData"

    fun testFigureBinding() {
        val parser = ManuscriptBindingParser(project)
        val content = """
            # Results

            <!-- acadus:figure id=fig_loss -->
            ![Training loss over epochs](../figures/loss.png)
        """.trimIndent()

        val result = parser.parseContent(content, "paper/manuscript.md")

        assertEquals(0, result.problems.size)
        assertEquals(1, result.bindings.size)

        val binding = result.bindings[0]
        assertEquals("fig_loss", binding.artifactId)
        assertEquals(ArtifactKind.FIGURE, binding.kind)
        assertEquals("paper/manuscript.md", binding.manuscriptPath)
        assertNull(binding.renderedText)
    }

    fun testValueBinding() {
        val parser = ManuscriptBindingParser(project)
        val content = "The accuracy is <!--acadus:value id=acc-->92.40%<!--/acadus:value--> on the test set."

        val result = parser.parseContent(content, "paper/manuscript.md")

        assertEquals(0, result.problems.size)
        assertEquals(1, result.bindings.size)

        val binding = result.bindings[0]
        assertEquals("acc", binding.artifactId)
        assertEquals(ArtifactKind.VALUE, binding.kind)
        assertEquals("92.40%", binding.renderedText)

        val valueText = content.substring(binding.startOffset, binding.endOffset)
        assertEquals("92.40%", valueText)
    }

    fun testMultipleBindings() {
        val parser = ManuscriptBindingParser(project)
        val content = """
            <!-- acadus:figure id=fig_loss -->
            ![Loss](../figures/loss.png)

            The accuracy is <!--acadus:value id=acc-->92.40%<!--/acadus:value--> on the test set.
        """.trimIndent()

        val result = parser.parseContent(content, "paper/manuscript.md")

        assertEquals(0, result.problems.size)
        assertEquals(2, result.bindings.size)

        val figBinding = result.bindings.first { it.kind == ArtifactKind.FIGURE }
        assertEquals("fig_loss", figBinding.artifactId)

        val valBinding = result.bindings.first { it.kind == ArtifactKind.VALUE }
        assertEquals("acc", valBinding.artifactId)
        assertEquals("92.40%", valBinding.renderedText)
    }

    fun testUnmatchedOpenAnchor() {
        val parser = ManuscriptBindingParser(project)
        val content = "Text with <!--acadus:value id=acc-->92.40% but no close anchor."

        val result = parser.parseContent(content, "paper/manuscript.md")

        assertEquals(0, result.bindings.size)
        assertEquals(1, result.problems.size)
        assertTrue(result.problems[0].message.contains("Unmatched"))
        assertTrue(result.problems[0].message.contains("acc"))
    }

    fun testUnmatchedCloseAnchor() {
        val parser = ManuscriptBindingParser(project)
        val content = "Text with 92.40%<!--/acadus:value--> but no open anchor."

        val result = parser.parseContent(content, "paper/manuscript.md")

        assertEquals(0, result.bindings.size)
        assertEquals(1, result.problems.size)
        assertTrue(result.problems[0].message.contains("Unmatched"))
    }

    fun testAnchorIdValidation() {
        val parser = ManuscriptBindingParser(project)
        // IDs must match [A-Za-z0-9_]+
        val content = "<!--acadus:value id=valid_id_123-->value<!--/acadus:value-->"

        val result = parser.parseContent(content, "paper/manuscript.md")

        assertEquals(1, result.bindings.size)
        assertEquals("valid_id_123", result.bindings[0].artifactId)
    }

    fun testAcceptanceManuscript() {
        myFixture.copyFileToProject("acceptance/paper/manuscript.md", "paper/manuscript.md")

        val file = myFixture.findFileInTempDir("paper/manuscript.md")!!
        val parser = ManuscriptBindingParser(project)
        val result = parser.parseFile(file)

        assertEquals("Expected 0 problems but got: ${result.problems}", 0, result.problems.size)
        assertEquals(2, result.bindings.size)

        val figBinding = result.bindings.first { it.kind == ArtifactKind.FIGURE }
        assertEquals("fig_loss", figBinding.artifactId)

        val valBinding = result.bindings.first { it.kind == ArtifactKind.VALUE }
        assertEquals("acc", valBinding.artifactId)
        assertEquals("92.40%", valBinding.renderedText)
    }

    fun testFigureBindingCoversImage() {
        val parser = ManuscriptBindingParser(project)
        val content = """<!-- acadus:figure id=fig_loss -->
![Training loss](../figures/loss.png)"""

        val result = parser.parseContent(content, "test.md")

        assertEquals(1, result.bindings.size)
        val binding = result.bindings[0]
        // The binding should cover from the comment start through the image
        val boundText = content.substring(binding.startOffset, binding.endOffset)
        assertTrue("Binding should include the image", boundText.contains("!["))
    }

    fun testValueBindingPreservesWhitespace() {
        val parser = ManuscriptBindingParser(project)
        val content = "Result: <!--acadus:value id=acc--> 93.85% <!--/acadus:value--> done."

        val result = parser.parseContent(content, "test.md")

        assertEquals(1, result.bindings.size)
        assertEquals(" 93.85% ", result.bindings[0].renderedText)
    }
}
