package com.jetbrains.acadus.mcp

import com.intellij.openapi.progress.EmptyProgressIndicator
import com.jetbrains.acadus.adapters.exp.FakeAcadusExp
import com.jetbrains.acadus.adapters.exp.FakeExpTestCase
import com.jetbrains.acadus.settings.AcadusRunnerSettings
import com.jetbrains.acadus.settings.RunnerKind
import java.io.File

/** The agent tools that run producers and list targets follow the runner setting. */
class RunnerToolsTest : FakeExpTestCase() {

    override fun setUp() {
        super.setUp()
        File(baseDir, ".acadus").mkdirs()
        myFixture.addFileToProject(".acadus/manifest.yaml", """
            version: 2
            producers:
              - id: train
                run: {kind: python, script: scripts/train.py}
                params: {lr: {default: 0.1}}
                target: laptop
                artifacts:
                  - {id: fig, kind: figure, path: out/fig.png}
              - id: prep
                run: {kind: command, argv: [make, data]}
                artifacts:
                  - {id: d, kind: figure, path: out/d.png}
        """.trimIndent())
        myFixture.addFileToProject("scripts/train.py", "print('x')")
        project.getService(com.jetbrains.acadus.engine.ProvenanceGraphService::class.java).rebuild()
    }

    private fun assertToolError(fragment: String, block: () -> Unit) {
        try {
            block()
        } catch (error: AcadusToolException) {
            assertTrue("expected '$fragment' in '${error.message}'", error.message.orEmpty().contains(fragment))
            return
        }
        fail("expected a tool error mentioning '$fragment'")
    }

    fun testTargetsListsWhatAcadusExpKnows() {
        fake.targets(FakeAcadusExp.THREE_TARGETS)

        val report = RunnerOps(project).targets()

        assertEquals("acadus-exp", report.runner)
        assertEquals("laptop", report.defaultTarget)
        assertEquals(listOf("laptop", "box", "bad"), report.targets.map { it.name })
        assertEquals(listOf(true, true, false), report.targets.map { it.valid })
        assertEquals("gpu-box", report.targets[1].host)
        assertEquals("docker", report.targets[1].environment)
        assertEquals(listOf("unknown host 'weird'"), report.targets[2].problems)
        assertNull(report.note)
    }

    fun testWithNoTargetsConfiguredTheNoteSaysAcadusExpUsesALocalOne() {
        val report = RunnerOps(project).targets()
        assertEquals(listOf("local"), report.targets.map { it.name })
        assertTrue(report.note!!, report.note!!.contains("implicit local"))
    }

    fun testTargetsUnderTheBuiltInRunnerExplainsThereAreNone() {
        AcadusRunnerSettings.getInstance(project).state.runner = RunnerKind.BUILT_IN

        val report = RunnerOps(project).targets()

        assertEquals("built-in", report.runner)
        assertTrue(report.targets.isEmpty())
        assertTrue(report.note!!.contains("this machine only"))
        assertEquals(0, fake.calls().size)
    }

    fun testTargetsWhenAcadusExpIsMissingSaysSoInTheNote() {
        AcadusRunnerSettings.getInstance(project).state.acadusExpExecutablePath = File(fake.dir, "gone").path
        val report = RunnerOps(project).targets()
        assertTrue(report.targets.isEmpty())
        assertEquals("acadus-exp is not installed", report.note)
    }

    fun testCheckTargetReturnsEachCheck() {
        fake.checks("""{"box": {"checks": [{"check": "connection", "status": "ok", "message": "gpu-box answers"},
            {"check": "rsync", "status": "warning", "message": "rsync missing"}], "failed": 0, "warnings": 1}}""")

        val report = RunnerOps(project).checkTarget("box")

        assertTrue(report.ok)
        assertEquals("box", report.target)
        assertEquals(1, report.warnings)
        assertEquals(listOf("connection" to "ok", "rsync" to "warning"), report.checks.map { it.check to it.status })
    }

    fun testCheckTargetReportsAFailedCheckAsAResultAndAnUnknownTargetAsAnError() {
        fake.checks("""{"box": {"checks": [{"check": "connection", "status": "failed", "message": "refused"}], "failed": 1, "warnings": 0}}""")

        val report = RunnerOps(project).checkTarget("box")
        assertFalse(report.ok)
        assertEquals(1, report.failed)

        assertToolError("no target named 'nope'") { RunnerOps(project).checkTarget("nope") }
    }

    fun testCheckTargetNeedsAcadusExp() {
        AcadusRunnerSettings.getInstance(project).state.runner = RunnerKind.BUILT_IN
        assertToolError("built-in runner") { RunnerOps(project).checkTarget("box") }

        AcadusRunnerSettings.getInstance(project).state.runner = RunnerKind.ACADUS_EXP
        AcadusRunnerSettings.getInstance(project).state.acadusExpExecutablePath = File(fake.dir, "gone").path
        assertToolError("acadus-exp was not found") { RunnerOps(project).checkTarget("box") }
    }

    fun testRegenerateWithATargetAndParamsReachesAcadusExp() {
        val report = RegenerationOps(project).regenerate("train", EmptyProgressIndicator(), "box", mapOf("lr" to "0.5"))

        val run = report.runs.single()
        assertTrue(run.succeeded)
        assertEquals("acadus-exp", run.runner)
        assertEquals("train-fake-001", run.runId)
        assertEquals("finished", run.state)
        val args = fake.callsTo("run").single()
        assertEquals("box", args[args.indexOf("--target") + 1])
        assertTrue("lr=0.5" in args)
    }

    fun testRegenerateWithATargetUnderTheBuiltInRunnerIsAnErrorAndRunsNothing() {
        AcadusRunnerSettings.getInstance(project).state.runner = RunnerKind.BUILT_IN

        assertToolError("need the acadus-exp runner") { RegenerationOps(project).regenerate("train", EmptyProgressIndicator(), "box", null) }
        assertToolError("need the acadus-exp runner") { RegenerationOps(project).regenerate("train", EmptyProgressIndicator(), null, mapOf("lr" to "1")) }
        assertToolError("need the acadus-exp runner") { RegenerationOps(project).regenerateAllStale(EmptyProgressIndicator(), "box") }
        assertEquals(0, fake.calls().size)
    }

    fun testRegenerateWhenAcadusExpIsMissingReportsItInTheRunAndSwitchesNothing() {
        AcadusRunnerSettings.getInstance(project).state.acadusExpExecutablePath = File(fake.dir, "gone").path

        val run = RegenerationOps(project).regenerate("train", EmptyProgressIndicator()).runs.single()

        assertFalse(run.succeeded)
        assertEquals("acadus-exp-missing", run.failureCode)
        assertTrue(run.stderrTail.contains("acadus-exp"))
        assertEquals(RunnerKind.ACADUS_EXP, AcadusRunnerSettings.getInstance(project).runner())
    }

    fun testACommandProducerRunsThroughAcadusExpAndIsRefusedByTheBuiltInRunner() {
        val viaExp = RegenerationOps(project).regenerate("prep", EmptyProgressIndicator()).runs.single()
        assertTrue(viaExp.succeeded)

        AcadusRunnerSettings.getInstance(project).state.runner = RunnerKind.BUILT_IN
        val viaBuiltIn = RegenerationOps(project).regenerate("prep", EmptyProgressIndicator()).runs.single()
        assertFalse(viaBuiltIn.succeeded)
        assertEquals("not-supported", viaBuiltIn.failureCode)
        assertTrue(viaBuiltIn.stderrTail.contains("Python scripts only"))
    }

    fun testListProducersShowsTheRunKindTargetAndParams() {
        val producers = ProvenanceOps(project).listProducers().associateBy { it.id }

        assertEquals("python", producers.getValue("train").runKind)
        assertEquals("laptop", producers.getValue("train").target)
        assertEquals(listOf("lr"), producers.getValue("train").paramNames)
        assertEquals("command", producers.getValue("prep").runKind)
        assertEquals("make data", producers.getValue("prep").script)
    }

    fun testTheRunnerToolsAreRegisteredWithTheirArguments() {
        fun tool(name: String) = com.intellij.mcpserver.McpToolsProvider.EP.extensionList.flatMap { it.getTools() }.single { it.descriptor.name == name }.descriptor
        fun args(name: String) = tool(name).inputSchema.propertiesSchema.keys - "projectPath"

        assertEquals(emptySet<String>(), args("acadus_targets"))
        assertEquals(setOf("target"), args("acadus_check_target"))
        assertEquals(setOf("producerId", "artifactId", "target", "params"), args("acadus_regenerate"))
        assertEquals(setOf("target"), args("acadus_regenerate_all_stale"))
        assertTrue(tool("acadus_regenerate").description.contains("acadus_targets"))
    }
}
