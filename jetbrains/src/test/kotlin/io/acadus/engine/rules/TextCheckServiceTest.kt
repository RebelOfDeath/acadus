package io.acadus.engine.rules

import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.project.guessProjectDir
import io.acadus.agents.AgentKind
import io.acadus.agents.AgentResult
import io.acadus.agents.AgentStatus
import io.acadus.agents.PromptRef
import io.acadus.settings.AcadusSettings
import io.acadus.settings.AiBackend
import java.io.File

/** Mirrors `core/test/rules/TextCheckService.test.ts`. */
class TextCheckServiceTest : TextCheckTestCase() {

    private val both = listOf(finding("1.2", "ours > base"), finding("2.1", "base > ours"))

    private val document
        get() = FileDocumentManager.getInstance().getDocument(project.guessProjectDir()!!.findFileByRelativePath("paper/main.tex")!!)!!

    private fun edit(text: String) {
        WriteCommandAction.runWriteCommandAction(project) { document.setText(text) }
    }

    fun testReadsAllParagraphsInOneCallAndOnlyWhatChangedAfterThat() {
        manuscript(both)

        val first = check()

        assertEquals(listOf(2, 2, 1, 0), listOf(first.paragraphs, first.read, first.calls, first.unusable))
        assertEmpty(first.failures)
        assertEquals(
            listOf(
                listOf(1, "ours > base", "holds", "ours is 2, base is 1"),
                listOf(3, "base > ours", "broken", "base is 1, ours is 2")
            ),
            first.findings.map { listOf(it.line, it.rule, it.state, it.values) }
        )
        val job = engine.submitted.single().first
        assertEquals("text-check", job.role)
        assertEquals(AgentKind.COMPLETION, job.kind)
        assertEquals(PromptRef("text-check.system", 1), job.promptTemplate)

        val second = check()
        assertEquals(0 to 0, second.read to second.calls)
        assertEquals(first.findings, second.findings)

        reply(emptyList())
        edit(main.replace("is the best", "wins"))
        val third = check()
        assertEquals(1 to 1, third.read to third.calls)
        assertFalse("Our model" in engine.submitted.last().first.prompt)
        assertEquals(listOf("ours > base"), third.findings.map { it.rule })
    }

    fun testReadsAParagraphAgainWhenAValueItUsesChanged() {
        manuscript()
        check()

        result("{\"ours\": 3, \"base\": 1}")

        // Both paragraphs use `base`, only the first uses `ours`.
        assertEquals(1, check().read)
    }

    fun testAddsTheCacheToGitignore() {
        manuscript()
        check()

        assertEquals("build/\n\n.acadus/text-check.json\n", File(baseDir, ".gitignore").readText())
        assertTrue(File(baseDir, TextCheckStore.PATH).readText().startsWith("{\n  \"schema\": \"acadus-text-check/1\",\n  \"read\": {"))
    }

    fun testWritesARuleAboveItsSentenceAndAcceptsIt() {
        manuscript(listOf(finding("1.2", "ours > base")))
        val finding = check().findings.single()

        val outcome = background { checker.apply(listOf(finding)) }

        assertEquals(listOf(finding), outcome.applied)
        assertEmpty(outcome.skipped)
        val written = main.replace(" It beats", "\n% acadus:holds ours > base\nIt beats")
        assertEquals(written, document.text)
        assertFalse(FileDocumentManager.getInstance().isDocumentUnsaved(document))
        assertEquals(listOf(RuleState.HOLDS), project.service<TextRuleService>().check().rules.map { it.checked.state })
        val next = check()
        assertEquals(0, next.read)
        assertEmpty(next.findings)
    }

    fun testARuleIsStatedForEveryEqualSentenceOfTheFile() {
        manuscript(listOf(finding("3.2", "ours > base")))
        edit("$main\nAgain, ours is \\acadusvalue{ours}. It beats the baseline (\\acadusvalue{base}).\n")
        background { checker.apply(check().findings) }

        assertEmpty(check().findings)
        assertEquals(1, document.text.split("acadus:holds").size - 1)
    }

    fun testSkipsARuleWhoseSentenceChanged() {
        manuscript(listOf(finding("1.2", "ours > base")))
        val finding = check().findings.single()
        edit(main.replace("It beats", "It matches"))

        val outcome = background { checker.apply(listOf(finding)) }

        assertEmpty(outcome.applied)
        assertEquals(listOf("The sentence changed since it was read."), outcome.skipped.map { it.second })
    }

    fun testADismissedFindingStaysAwayEvenAfterTheValuesChange() {
        manuscript(listOf(finding("1.2", "ours > base")))
        background { checker.dismiss(check().findings) }

        result("{\"ours\": 3, \"base\": 1}")

        assertEmpty(check().findings)
    }

    fun testAFailedCallIsReportedAndItsParagraphsAreReadNextTime() {
        manuscript()
        engine.behavior = { _, handle -> handle.complete(AgentResult(AgentStatus.FAILED, error = "no quota")) }

        val failed = check()

        assertEquals(0 to 1, failed.read to failed.calls)
        assertTrue(failed.failures.toString(), "no quota" in failed.failures.single())
        reply(emptyList())
        assertEquals(2, check().read)
    }

    fun testWithAiOffOnlyWhatWasReadIsListed() {
        manuscript(both)
        check()
        AcadusSettings.getInstance().state.aiBackend = AiBackend.NONE

        assertEquals(2, check().findings.size)
        edit(main.replace("is the best", "wins"))
        val error = expectFailure<TextCheckException> { check() }
        assertTrue(error.message, "no text is sent to a model" in error.message.orEmpty())
        assertEquals(1, engine.submitted.size)
    }

    fun testChecksOneFile() {
        manuscript()
        myFixture.addFileToProject("paper/other.tex", "Only \\acadusvalue{ours} here.\n")

        assertEquals(1, check("paper/other.tex").paragraphs)
        assertEquals("nope.tex is not a .tex file of this project.", expectFailure<TextCheckException> { check("nope.tex") }.message)
    }
}
