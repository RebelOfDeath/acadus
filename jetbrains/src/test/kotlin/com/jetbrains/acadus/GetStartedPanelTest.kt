package com.jetbrains.acadus

import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.ui.GetStartedPanel
import javax.swing.JLabel

class GetStartedPanelTest : BasePlatformTestCase() {

    /** Every step's action begins with `e.project ?: return`; an empty context made them all no-ops. */
    fun testStepLinksRunActionsWithTheProject() {
        val panel = GetStartedPanel(project, testRootDisposable)

        val context = panel.actionDataContext(JLabel())

        assertSame(project, CommonDataKeys.PROJECT.getData(context))
    }

    /** Register as Producer only runs with a .py file in its context, so the link supplies the one the user picked. */
    fun testChosenScriptIsPassedToTheAction() {
        val script = myFixture.addFileToProject("scripts/train.py", "print('x')").virtualFile

        val context = GetStartedPanel(project, testRootDisposable).actionDataContext(JLabel(), script)

        assertSame(script, CommonDataKeys.VIRTUAL_FILE.getData(context))
    }
}
