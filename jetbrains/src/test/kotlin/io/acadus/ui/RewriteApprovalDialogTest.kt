package io.acadus.ui

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import io.acadus.model.ArtifactKind
import io.acadus.model.Binding
import io.acadus.model.ProposedRewrite

class RewriteApprovalDialogTest : BasePlatformTestCase() {

    private fun rewrite(old: String?, new: String?) = ProposedRewrite(
        binding = Binding("max_epochs", "paper/main.tex", 10, 20, ArtifactKind.VALUE),
        originalSentence = "each trained for \\acadusvalue{max_epochs} epochs.",
        proposedSentence = "each trained for up to \\acadusvalue{max_epochs} epochs.",
        oldValue = old,
        newValue = new
    )

    /** The dialog used to show only the diff, with no word of which number had changed. */
    fun testHeaderSaysWhichValueChangedAndWhere() {
        val header = RewriteApprovalDialog.headerText(rewrite("120", "100"))
        assertTrue(header, header.contains("max_epochs changed from 120 to 100"))
        assertTrue(header, header.contains("paper/main.tex"))
    }

    fun testHeaderWithoutTheValues() {
        val header = RewriteApprovalDialog.headerText(rewrite(null, null))
        assertTrue(header, header.contains("max_epochs changed."))
    }

    fun testTitleCountsTheSeries() {
        assertEquals("Proposed Prose Rewrite", RewriteApprovalDialog.titleText(1, 1))
        assertEquals("Proposed Prose Rewrite 2 of 4", RewriteApprovalDialog.titleText(2, 4))
    }
}
