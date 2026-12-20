package com.jetbrains.acadus

import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.testFramework.MapDataContext
import com.intellij.testFramework.TestActionEvent
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.actions.BoldToggleAction
import com.jetbrains.acadus.actions.ItalicToggleAction
import com.jetbrains.acadus.actions.LinkToggleAction
import com.jetbrains.acadus.actions.UnderlineToggleAction

class LatexInlineStyleActionTest : BasePlatformTestCase() {

    private fun eventFor(action: com.intellij.openapi.actionSystem.AnAction) =
        TestActionEvent.createTestEvent(
            action,
            MapDataContext().apply {
                put(CommonDataKeys.EDITOR, myFixture.editor)
                put(CommonDataKeys.PSI_FILE, myFixture.file)
                put(CommonDataKeys.PROJECT, project)
            },
        )

    fun testBoldWrapsSelection() {
        myFixture.configureByText("paper.tex", "hello <selection>world</selection> end")
        val action = BoldToggleAction()
        action.actionPerformed(eventFor(action))
        assertEquals("hello \\textbf{world} end", myFixture.editor.document.text)
    }

    fun testBoldUnwrapsInnerSelectionOfAlreadyBoldedText() {
        myFixture.configureByText("paper.tex", "hello \\textbf{<selection>world</selection>} end")
        val action = BoldToggleAction()
        action.actionPerformed(eventFor(action))
        assertEquals("hello world end", myFixture.editor.document.text)
    }

    fun testBoldUnwrapsWhenWholeMacroSelected() {
        myFixture.configureByText("paper.tex", "hello <selection>\\textbf{world}</selection> end")
        val action = BoldToggleAction()
        action.actionPerformed(eventFor(action))
        assertEquals("hello world end", myFixture.editor.document.text)
    }

    fun testItalicWrapsSelection() {
        myFixture.configureByText("paper.tex", "<selection>word</selection>")
        val action = ItalicToggleAction()
        action.actionPerformed(eventFor(action))
        assertEquals("\\textit{word}", myFixture.editor.document.text)
    }

    fun testUnderlineTogglesBackAndForth() {
        myFixture.configureByText("paper.tex", "<selection>word</selection>")
        val action = UnderlineToggleAction()
        action.actionPerformed(eventFor(action))
        assertEquals("\\underline{word}", myFixture.editor.document.text)
    }

    fun testLinkWrapsSelectionWithGivenUrl() {
        myFixture.configureByText("paper.tex", "hello \\href{https://example.com}{<selection>world</selection>} end")
        val action = LinkToggleAction()
        action.actionPerformed(eventFor(action))
        assertEquals("hello world end", myFixture.editor.document.text)
    }

    fun testBoldUnwrapsWhenCaretInsideWithNoSelection() {
        myFixture.configureByText("paper.tex", "hello \\textbf{wo<caret>rld} end")
        val action = BoldToggleAction()
        action.actionPerformed(eventFor(action))
        assertEquals("hello world end", myFixture.editor.document.text)
    }

    fun testBoldUnwrapsWhenSelectionIsSubsetOfInnerText() {
        myFixture.configureByText("paper.tex", "hello \\textbf{w<selection>orl</selection>d} end")
        val action = BoldToggleAction()
        action.actionPerformed(eventFor(action))
        assertEquals("hello world end", myFixture.editor.document.text)
    }

    fun testBoldDoesNotNestWhenRetoggledWithoutSelection() {
        myFixture.configureByText("paper.tex", "hello \\textbf{world<caret>} end")
        val action = BoldToggleAction()
        action.actionPerformed(eventFor(action))
        assertEquals("hello world end", myFixture.editor.document.text)
        assertFalse(myFixture.editor.document.text.contains("\\textbf{\\textbf"))
    }

    fun testLinkUnwrapsWhenCaretInsideWithNoSelection() {
        myFixture.configureByText("paper.tex", "hello \\href{https://example.com}{wo<caret>rld} end")
        val action = LinkToggleAction()
        action.actionPerformed(eventFor(action))
        assertEquals("hello world end", myFixture.editor.document.text)
    }
}
