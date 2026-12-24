package io.acadus.inspection

import com.intellij.lang.annotation.HighlightSeverity
import io.acadus.engine.rules.TextRuleTestCase

class LaTeXTextRuleInspectionTest : TextRuleTestCase() {

    private fun highlight(vararg lines: String): List<Triple<String, String, HighlightSeverity>> {
        declareValues()
        myFixture.configureByText("paper.tex", lines.joinToString("\n", postfix = "\n"))
        myFixture.enableInspections(LaTeXTextRuleInspection::class.java)
        return found()
    }

    private fun found() = myFixture.doHighlighting()
        .filter { it.inspectionToolId == "LaTeXTextRule" }
        .map { Triple(it.description, myFixture.editor.document.text.substring(it.startOffset, it.endOffset), it.severity) }

    fun testStatesAndRanges() {
        val found = highlight(
            "% acadus:holds a > c", "A is above C.",
            "% acadus:holds nope > 1", "Something.",
            "% acadus:holds a = c", "Equal."
        )

        assertEquals(
            listOf(
                Triple("This claim does not hold: a > c (a is 0.812, c is 0.9).", "% acadus:holds a > c", HighlightSeverity.WARNING),
                Triple("Unknown id 'nope'.", "% acadus:holds nope > 1", HighlightSeverity.WARNING),
                Triple("Use == to compare two values.", "= c", HighlightSeverity.WARNING)
            ),
            found
        )
    }

    fun testAcceptRuleFixAcceptsThatRuleOnly() {
        val found = highlight("% acadus:holds a < <caret>b", "A is below B.", "% acadus:holds a < c", "A is below C.")

        val isNew = "This rule is new. Accept it if it says what the sentence claims."
        assertEquals(2, found.count { it.first == isNew && it.third == HighlightSeverity.WEAK_WARNING })
        assertEquals(1, found.count { it.first == "a and b differ, but both print as 0.81." })

        myFixture.launchAction(myFixture.getAllQuickFixes().first { it.familyName == "Accept Rule" && it.text == "Accept Rule" })

        val after = found()
        assertEquals(after.toString(), 1, after.count { it.first == isNew })
        assertTrue(rulesFile.readText(), rulesFile.readText().count { it == '{' } == 2)
    }

    fun testAFileWithoutRulesIsLeftAlone() {
        assertTrue(highlight("% a remark", "Text.").isEmpty())
    }
}
