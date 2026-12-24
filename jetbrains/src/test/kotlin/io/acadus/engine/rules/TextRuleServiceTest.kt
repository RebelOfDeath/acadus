package io.acadus.engine.rules

import com.intellij.notification.Notification
import com.intellij.notification.Notifications
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileDocumentManager
import io.acadus.engine.AcadusEvents
import io.acadus.ui.ReviewTextRulesDialog
import io.acadus.ui.TextRuleAfterRun

class TextRuleServiceTest : TextRuleTestCase() {

    private val service get() = project.service<TextRuleService>()

    private fun states() = service.check().rules.map { it.checked.state }

    fun testCheckReadsRawValuesAndPlaces() {
        declareValues()
        paper("% acadus:holds a < b", "A is below B.", "% acadus:holds gone > 1", "Gone.")

        val rules = service.check().rules

        assertEquals(listOf("paper/main.tex:1", "paper/main.tex:3"), rules.map { "${it.file}:${it.line}" })
        // The raw values decide, although both print as 0.81.
        assertEquals(RuleState.NEEDS_REVIEW, rules[0].checked.state)
        assertEquals(listOf("a and b differ, but both print as 0.81."), rules[0].checked.warnings)
        assertEquals(RuleState.CANNOT_CHECK, rules[1].checked.state)
        assertEquals("'gone' has no value yet.", rules[1].checked.message)
    }

    fun testAcceptRecordsTheSentenceAndTellsListeners() {
        declareValues()
        paper("% acadus:holds a < c", "A is below C.", "% acadus:holds b < c", "B is below C.")
        var changes = 0
        project.messageBus.connect(testRootDisposable).subscribe(AcadusEvents.TOPIC, object : AcadusEvents {
            override fun rulesChanged() {
                changes++
            }
        })

        val accepted = service.accept { it.line == 1 }

        assertEquals(listOf(1), accepted.map { it.line })
        assertEquals(RuleStore.format(listOf(AcceptedRule("a < c", RuleChecker.fingerprint("A is below C.")))), rulesFile.readText())
        assertEquals(listOf(RuleState.HOLDS, RuleState.NEEDS_REVIEW), states())
        assertEquals(1, changes)
    }

    fun testUnsavedTextCountsAndAnOldEntryIsDropped() {
        declareValues()
        val file = paper("% acadus:holds a < c", "A is below C.").virtualFile
        service.accept { true }
        val document = FileDocumentManager.getInstance().getDocument(file)!!
        WriteCommandAction.runWriteCommandAction(project) {
            document.setText("% acadus:holds a < c\nA stays below C.\n")
        }

        assertEquals(RuleState.NEEDS_REVIEW, states().single())
        service.accept { true }

        assertEquals(RuleStore.format(listOf(AcceptedRule("a < c", RuleChecker.fingerprint("A stays below C.")))), rulesFile.readText())
    }

    fun testAnUnreadableFileCountsAsNoneAndIsNotReplaced() {
        declareValues()
        paper("% acadus:holds a < c", "A is below C.")
        write(RuleStore.PATH, "not json")

        val report = service.check()

        assertEquals(RuleStore.UNREADABLE, report.problem)
        assertEquals(RuleState.NEEDS_REVIEW, report.rules.single().checked.state)
        expectFailure<RuleStoreException> { service.accept { true } }
        assertEquals("not json", rulesFile.readText())
    }

    fun testAfterARunBrokenClaimsAreNotified() {
        declareValues()
        paper("% acadus:holds a > c", "A is above C.", "% acadus:holds a < c", "A is below C.")
        val notifications = mutableListOf<Notification>()
        project.messageBus.connect(testRootDisposable).subscribe(Notifications.TOPIC, object : Notifications {
            override fun notify(notification: Notification) {
                notifications += notification
            }
        })

        TextRuleAfterRun.check(project)

        val notification = notifications.single()
        assertEquals("1 claim in the text no longer holds", notification.title)
        assertEquals("paper/main.tex:1  a &gt; c", notification.content)
        assertEquals(listOf("Show", "Suggest Wording"), notification.actions.map { it.templateText })
    }

    fun testTheReviewDialogStartsWithNothingTicked() {
        declareValues()
        paper("% acadus:holds a < c", "A is below C.")
        val dialog = ReviewTextRulesDialog(project, service.check().rules)
        try {
            assertTrue(dialog.chosen.isEmpty())
            dialog.list.setItemSelected(dialog.list.getItemAt(0)!!, true)
            assertEquals(1, dialog.chosen.size)
        } finally {
            dialog.close(0)
        }
    }
}
