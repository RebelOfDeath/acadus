package com.jetbrains.acadus.agents

import com.intellij.openapi.components.service
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.AgentRoleEntry
import com.jetbrains.acadus.settings.AiBackend
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicBoolean

/** An engine whose behaviour a test scripts. */
class FakeAgentEngine(
    override val id: String = "fake",
    override val capabilities: Set<AgentCapability> = setOf(
        AgentCapability.COMPLETION, AgentCapability.AGENTIC, AgentCapability.MCP, AgentCapability.CLAUDE_CODE_SKILLS
    )
) : AgentEngine {

    val submitted = CopyOnWriteArrayList<Pair<AgentJob, String?>>()
    val cancelled = AtomicBoolean(false)
    var status = EngineStatus(available = true, version = "fake 1.0")

    /** Decides what a submitted job does. The default answers "ok" at once. */
    var behavior: (AgentJob, CompletableAgentHandle) -> Unit = { _, handle ->
        handle.complete(AgentResult(AgentStatus.SUCCEEDED, text = "ok"))
    }

    override fun check(executable: String?): EngineStatus = status

    override fun submit(job: AgentJob, resolvedModel: String?): AgentHandle {
        submitted += job to resolvedModel
        val handle = CompletableAgentHandle(job.id)
        handle.onCancel {
            cancelled.set(true)
            handle.complete(AgentResult(AgentStatus.FAILED, error = "stopped"))
        }
        behavior(job, handle)
        return handle
    }

    /** Never ends by itself; only a cancel ends it. */
    fun hang() {
        behavior = { _, _ -> }
    }

    fun reply(text: String) {
        behavior = { _, handle -> handle.complete(AgentResult(AgentStatus.SUCCEEDED, text = text)) }
    }
}

/**
 * Registers a [FakeAgentEngine] named `fake`, makes it the engine for every role, points job records
 * at a scratch directory, and restores the settings it touched.
 */
abstract class AgentTestCase : BasePlatformTestCase() {

    protected lateinit var fake: FakeAgentEngine
    protected lateinit var recordsDir: File
    protected val agents: AgentService get() = project.service<AgentService>()

    private var savedDefaultEngine = ""
    private var savedRoles: MutableList<AgentRoleEntry> = mutableListOf()
    private var savedBackend = AiBackend.CLAUDE_CLI
    private var savedModel = ""

    override fun setUp() {
        super.setUp()
        val state = AcadusSettings.getInstance().state
        savedDefaultEngine = state.agentDefaultEngine
        savedRoles = state.agentRoles
        savedBackend = state.aiBackend
        savedModel = state.claudeCliModel
        state.agentRoles = mutableListOf()
        state.agentDefaultEngine = "fake"
        // The rewrite role follows the old backend setting unless it has a row; NONE leaves it on
        // the default engine, so no test can reach a real claude CLI by accident.
        state.aiBackend = AiBackend.NONE

        fake = FakeAgentEngine()
        AgentEngine.EP_NAME.point.registerExtension(fake, testRootDisposable)

        recordsDir = kotlin.io.path.createTempDirectory("agent-jobs").toFile()
        agents.recordsDir = { recordsDir }
        agents.secrets = { emptyList() }
    }

    override fun tearDown() {
        try {
            val state = AcadusSettings.getInstance().state
            state.agentDefaultEngine = savedDefaultEngine
            state.agentRoles = savedRoles
            state.aiBackend = savedBackend
            state.claudeCliModel = savedModel
            recordsDir.deleteRecursively()
        } finally {
            super.tearDown()
        }
    }

    /**
     * Polls [condition] every 50 ms until it holds, and fails the test after [timeoutMs] (a limit for a broken run,
     * not a window the code under test has to meet). Tests wait on what they care about, never for a fixed time.
     */
    protected fun waitUntil(message: String, timeoutMs: Long = 30_000, condition: () -> Boolean) {
        val deadline = System.nanoTime() + timeoutMs * 1_000_000
        while (!condition()) {
            if (System.nanoTime() > deadline) fail("gave up after ${timeoutMs}ms waiting for: $message")
            Thread.sleep(50)
        }
    }

    /** Whether the OS process [pid] is running. */
    protected fun processAlive(pid: Long): Boolean = ProcessHandle.of(pid).map { it.isAlive }.orElse(false)

    protected fun completion(prompt: String = "hello", role: String = AgentRole.REWRITE, block: (AgentJob) -> AgentJob = { it }) =
        block(AgentJob(role = role, kind = AgentKind.COMPLETION, prompt = prompt))

    protected fun agentic(prompt: String = "do it", role: String = AgentRole.IMPLEMENT, block: (AgentJob) -> AgentJob = { it }) =
        block(AgentJob(role = role, kind = AgentKind.AGENTIC, prompt = prompt))

    protected fun setRow(role: String, engine: String = "", model: String = "") {
        AcadusSettings.getInstance().state.agentRoles.add(AgentRoleEntry().also {
            it.role = role
            it.engine = engine
            it.model = model
        })
    }
}
