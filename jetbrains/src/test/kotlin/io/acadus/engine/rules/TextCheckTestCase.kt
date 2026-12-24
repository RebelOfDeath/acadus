package io.acadus.engine.rules

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.testFramework.PlatformTestUtil
import io.acadus.agents.AgentEngine
import io.acadus.agents.AgentService
import io.acadus.agents.FakeAgentEngine
import io.acadus.settings.AcadusSettings
import io.acadus.settings.AgentRoleEntry
import io.acadus.settings.AiBackend
import java.io.File
import java.util.concurrent.Callable

/**
 * A project with two values (`ours` 2 and `base` 1), a manuscript with two paragraphs that use them, and a
 * [FakeAgentEngine] as the engine of the `text-check` and `rewrite` roles.
 */
abstract class TextCheckTestCase : TextRuleTestCase() {

    protected lateinit var engine: FakeAgentEngine
    private lateinit var recordsDir: File

    private var savedRoles: MutableList<AgentRoleEntry> = mutableListOf()
    private var savedBackend = AiBackend.CLAUDE_CLI

    protected val main = "Our model scores \\acadusvalue{ours}. It beats the baseline (\\acadusvalue{base}).\n\n" +
        "The baseline (\\acadusvalue{base}) is the best.\n"

    protected val checker get() = project.service<TextCheckService>()

    override fun setUp() {
        super.setUp()
        val state = AcadusSettings.getInstance().state
        savedRoles = state.agentRoles
        savedBackend = state.aiBackend
        state.agentRoles = listOf("text-check", "rewrite")
            .map { role -> AgentRoleEntry().also { it.role = role; it.engine = "fake" } }.toMutableList()
        state.aiBackend = AiBackend.CLAUDE_CLI
        engine = FakeAgentEngine()
        AgentEngine.EP_NAME.point.registerExtension(engine, testRootDisposable)
        recordsDir = kotlin.io.path.createTempDirectory("agent-jobs").toFile()
        project.service<AgentService>().recordsDir = { recordsDir }
        project.service<AgentService>().secrets = { emptyList() }
    }

    override fun tearDown() {
        try {
            val state = AcadusSettings.getInstance().state
            state.agentRoles = savedRoles
            state.aiBackend = savedBackend
            recordsDir.deleteRecursively()
        } finally {
            super.tearDown()
        }
    }

    protected fun manuscript(findings: List<Triple<String, String, String>> = emptyList(), text: String = main, values: String = "{\"ours\": 2, \"base\": 1}") {
        val artifacts = listOf("ours", "base").joinToString("") {
            "      - {id: $it, kind: value, path: out/m.json, selector: \"\$.$it\"}\n"
        }
        write(".acadus/manifest.yaml", "version: 1\nproducers:\n  - id: train\n    script: scripts/train.py\n    artifacts:\n$artifacts")
        result(values)
        write(".gitignore", "build/\n")
        mirror()
        myFixture.addFileToProject("paper/main.tex", text)
        reply(findings)
    }

    protected fun finding(sentence: String, rule: String, claim: String = "a claim") = Triple(sentence, rule, claim)

    protected fun reply(findings: List<Triple<String, String, String>>) {
        val entries = findings.joinToString(",") { (sentence, rule, claim) ->
            "{\"sentence\":\"$sentence\",\"rule\":\"$rule\",\"claim\":\"$claim\"}"
        }
        engine.reply("{\"findings\":[$entries]}")
    }

    /** Runs [block] off the EDT, as the plugin does, while the EDT serves what the block asks of it. */
    protected fun <T> background(block: () -> T): T = PlatformTestUtil.waitForFuture(
        ApplicationManager.getApplication().executeOnPooledThread(Callable { runCatching(block) }), 60_000
    ).getOrThrow()

    protected fun check(file: String? = null) = background { checker.check(file) }
}
