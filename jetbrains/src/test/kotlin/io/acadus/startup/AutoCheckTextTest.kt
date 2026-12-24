package io.acadus.startup

import com.intellij.notification.Notification
import com.intellij.notification.Notifications
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.project.guessProjectDir
import com.intellij.testFramework.PlatformTestUtil
import io.acadus.engine.rules.TextCheckTestCase
import io.acadus.settings.AcadusSettings
import io.acadus.settings.RulesFindClaims

class AutoCheckTextTest : TextCheckTestCase() {

    private val notified = mutableListOf<Notification>()
    private var saved = RulesFindClaims.ON_REQUEST

    override fun setUp() {
        super.setUp()
        saved = AcadusSettings.getInstance().state.rulesFindClaims
        project.messageBus.connect(testRootDisposable).subscribe(Notifications.TOPIC, object : Notifications {
            override fun notify(notification: Notification) {
                notified += notification
            }
        })
    }

    override fun tearDown() {
        try {
            AcadusSettings.getInstance().state.rulesFindClaims = saved
        } finally {
            super.tearDown()
        }
    }

    private fun save() {
        val file = project.guessProjectDir()!!.findFileByRelativePath("paper/main.tex")!!
        AutoCheckTextListener().beforeDocumentSaving(FileDocumentManager.getInstance().getDocument(file)!!)
        PlatformTestUtil.dispatchAllEventsInIdeEventQueue()
    }

    fun testASaveOnRequestReadsNothing() {
        manuscript(listOf(finding("1.2", "ours > base")))
        AcadusSettings.getInstance().state.rulesFindClaims = RulesFindClaims.ON_REQUEST

        save()
        project.service<AutoCheckText>().flush()

        assertEmpty(engine.submitted)
    }

    fun testAutomaticallyAnnouncesOnlyNewFindings() {
        manuscript(listOf(finding("1.2", "ours > base")))
        AcadusSettings.getInstance().state.rulesFindClaims = RulesFindClaims.AUTOMATIC

        save()
        project.service<AutoCheckText>().flush()
        save()
        project.service<AutoCheckText>().flush()
        PlatformTestUtil.dispatchAllEventsInIdeEventQueue()

        assertEquals(listOf("Check Text found 1 claim to review"), notified.map { it.title })
        assertEquals(listOf("Review"), notified.single().actions.map { it.templateText })
        assertEquals(1, engine.submitted.size)
    }
}
