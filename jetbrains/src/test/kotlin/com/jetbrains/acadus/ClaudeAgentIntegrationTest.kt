package com.jetbrains.acadus

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.openapi.application.WriteAction
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.openapi.roots.ModuleRootManager
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VfsUtil
import com.intellij.testFramework.PsiTestUtil
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.agents.AgentJob
import com.jetbrains.acadus.agents.AgentKind
import com.jetbrains.acadus.agents.AgentLimits
import com.jetbrains.acadus.agents.AgentPermissions
import com.jetbrains.acadus.agents.AgentRole
import com.jetbrains.acadus.agents.AgentService
import com.jetbrains.acadus.agents.AgentStatus
import com.jetbrains.acadus.agents.PermissionProfile
import com.jetbrains.acadus.engine.ClaimGroundingService
import com.jetbrains.acadus.engine.ProjectScaffolder
import com.jetbrains.acadus.engine.PropagationService
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector
import com.jetbrains.acadus.engine.latex.LaTeXCompilationService
import com.jetbrains.acadus.engine.latex.LaTeXToolchainCheck
import com.jetbrains.acadus.model.ArtifactKind
import com.jetbrains.acadus.model.StaleReason
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.AiBackend
import com.jetbrains.acadus.settings.LaTeXEngine
import com.jetbrains.acadus.ui.RewriteApprovalFlow
import org.junit.Assume.assumeTrue
import java.io.File

/**
 * End-to-end agent integration test — deliberately NOT part of the regular `test` task. It
 * shells out to a real, authenticated `claude` CLI (real Anthropic usage/cost), and needs a
 * real python3+numpy and a LaTeX toolchain (latexmk) on PATH to actually execute the generated
 * project. Run explicitly via `./gradlew agentIntegrationTest`. See build.gradle.kts for how
 * this class is excluded from `test` and included in that task via classname pattern (JUnit4
 * `@Category` filtering doesn't reliably apply here since every test in this codebase is a
 * plain BasePlatformTestCase / JUnit3-style TestCase, not annotation-driven).
 *
 * If `claude`, python3+numpy, or latexmk is missing, the test SKIPS (via [assumeTrue]) rather
 * than failing — that distinguishes "prerequisite not installed" from "prerequisite present but
 * broken," which should fail loudly.
 *
 * Happy path exercised by [testAgentGeneratedProjectWiresIntoAcadus], in order:
 *
 *  1. Scaffold a fresh Acadus project exactly as "Initialize Research Project" would: a
 *     `.acadus/manifest.yaml` skeleton, `CLAUDE.md` + `.claude/skills/acadus/SKILL.md` that
 *     teach coding agents the manifest/binding conventions, and a `paper/main.tex` skeleton.
 *  2. Drop a real iris.csv under `data/`.
 *  3. Hand a literal, realistic user prompt ("build a numpy MLP classifier for iris, write a
 *     report with EDA + results + tables, use train/val/test splits") to a REAL `claude` CLI
 *     session with full tool access and `--permission-mode bypassPermissions` (no edit/bash/
 *     skill prompts), and let it run to completion. Expectation: guided by the scaffolded
 *     SKILL.md, Claude writes its own training script, declares producers/artifacts in
 *     `.acadus/manifest.yaml`, and binds values/figures into `paper/main.tex` via
 *     `\acadusvalue{}` / `% acadus:figure id=` — entirely on its own, no hand-holding here.
 *  4. Rebuild the provenance graph and confirm what the agent wrote actually parses into real
 *     producers/artifacts/bindings (structural checks only — an LLM's exact ids/wording aren't
 *     something a test can assert on).
 *  5. Confirm everything starts out NEVER_PRODUCED (nothing has run through Acadus yet).
 *  6. Regenerate every declared producer for real (real python3 execution) and confirm success.
 *  7. Confirm staleness clears, ClaimGroundingService reports no drift, and the manuscript
 *     actually compiles to a real PDF via latexmk.
 *  8. Corrupt the tracked input data (shuffle iris.csv's species column with a fixed seed, so
 *     labels no longer correspond to real features) — a change large enough that any prose
 *     describing "strong"/"near-perfect"/"highly discriminative" performance would become wrong.
 *  9. Regenerate the affected producer(s) again for real. Confirm staleness had flagged
 *     INPUT_CHANGED beforehand, and that PropagationService now proposes a real AI-generated
 *     rewrite for the sentence bound to the changed value (PropagationService ->
 *     AiRewriteService -> a real `claude` CLI call — see PropagationRewriteTest for the
 *     fast/offline-fake version of this same wiring).
 * 10. Apply that rewrite via the exact RewriteApprovalFlow.applyRewrite the UI uses, and
 *     confirm it landed while the `\acadusvalue{}` macro survived (so future regenerations
 *     still keep the number itself up to date).
 */
class ClaudeAgentIntegrationTest : BasePlatformTestCase() {

    companion object {
        private val USER_PROMPT = """
            I have added a dataset in ./data/iris.csv to my project. I want to use a custom mlp
            implementation using numpy to classify the different types of iris and then I want
            to write a report on the results. I want the report to have EDA sections and also to
            include the results and the tables. Please write both the code and the report. Apply
            train/test/val splits to the dataset.
        """.trimIndent()

        private const val DEFAULT_AGENT_TIMEOUT_MS = 20 * 60 * 1000
    }

    private lateinit var projectDir: File
    private lateinit var errorSuppressionToken: com.intellij.openapi.application.AccessToken

    override fun tearDown() {
        try {
            val debugDir = System.getenv("ACADUS_DEBUG_PERSIST_DIR")
            if (debugDir != null && this::projectDir.isInitialized && projectDir.exists()) {
                val dest = File(debugDir)
                dest.deleteRecursively()
                projectDir.copyRecursively(dest, overwrite = true)
            }
        } finally {
            if (this::errorSuppressionToken.isInitialized) errorSuppressionToken.finish()
            super.tearDown()
        }
    }

    override fun setUp() {
        super.setUp()
        // The real content root added below makes many new .py/.tex files visible to
        // background indexing/inspections (PythonCore, TeXiFy) that never run against the
        // light fixture's synthetic root. An unrelated bundled-plugin Kotlin-runtime version
        // mismatch there (observed as NoSuchMethodError inside PyTypeCheckedElementVisitor and
        // elsewhere in background coroutines) otherwise gets escalated by TestLoggerFactory into
        // a hard failure of this test, even though it has nothing to do with the scenario under
        // test. Spans the whole test lifecycle (not just the test method body) because these
        // background tasks run asynchronously and aren't guaranteed to fire within any narrower
        // window.
        errorSuppressionToken = com.intellij.testFramework.LoggedErrorProcessor.executeWith(
            object : com.intellij.testFramework.LoggedErrorProcessor() {
                override fun processError(
                    category: String, message: String, details: Array<String>, t: Throwable?
                ): MutableSet<com.intellij.testFramework.LoggedErrorProcessor.Action> =
                    com.intellij.testFramework.LoggedErrorProcessor.Action.NONE
            }
        )
        // BasePlatformTestCase's default project root ("/src") lives purely in an in-memory
        // TempFileSystem with no real disk backing at all — fine for PSI-level tests, but this
        // test needs a real directory: the `claude` CLI, python3, and latexmk are real
        // subprocesses that only ever see real files. Swap the module's content root for
        // project.basePath (already a real, disk-backed scratch directory IntelliJ creates for
        // every test project) so project.guessProjectDir() resolves to a real path too, and
        // every Acadus service that reads via one or the other agrees on the same directory.
        projectDir = File(project.basePath!!)
        projectDir.mkdirs()
        val realVf = LocalFileSystem.getInstance().refreshAndFindFileByIoFile(projectDir)!!
        WriteAction.runAndWait<Exception> {
            val rootManager = ModuleRootManager.getInstance(module)
            for (root in rootManager.contentRoots.toList()) {
                PsiTestUtil.removeContentEntry(module, root)
            }
            PsiTestUtil.addContentRoot(module, realVf)
            // Excluded (but still a content root, so guessProjectDir()/findFileByRelativePath
            // still resolve real files here) so PythonCore/TeXiFy never run background
            // indexing/inspections over the agent's generated .py/.tex files — irrelevant to
            // what this test verifies, and a bundled-plugin Kotlin-runtime bug there
            // (PyTypeCheckedElementVisitor NoSuchMethodError) otherwise fails the test outright.
            PsiTestUtil.addExcludedRoot(module, realVf)
        }
    }

    fun testAgentGeneratedProjectWiresIntoAcadus() {
        val cliPath = resolveClaudeCliPath()
        assumeAvailable(listOf(cliPath, "--version"), "claude CLI")
        assumeAvailable(listOf("python3", "-c", "import numpy"), "python3 + numpy")
        assumeTrue("latexmk is not available on this machine; skipping agent integration test",
            LaTeXToolchainCheck.validate(LaTeXEngine.LATEXMK).found)

        AcadusSettings.getInstance().state.also {
            it.aiBackend = AiBackend.CLAUDE_CLI
            it.claudeCliExecutablePath = cliPath
            it.latexEngine = LaTeXEngine.LATEXMK
        }

        // --- Phase 1-2: scaffold the project + seed the real dataset ------------------------
        ProjectScaffolder.scaffold(projectDir, "paper", ProjectScaffolder.ScaffoldOptions())
        // Irrelevant to this scenario and would add a network dependency (marketplace fetch)
        // to a headless session that has nothing to do with citation checking.
        File(projectDir, ".claude/settings.json").delete()
        File(projectDir, "data").mkdirs()
        File("src/test/testData/agent/iris.csv").copyTo(File(projectDir, "data/iris.csv"), overwrite = true)
        refreshProjectTree()

        // --- Phase 3: hand off to a real Claude Code agentic session ------------------------
        val agentOutput = runClaude(cliPath, USER_PROMPT, agentTimeoutMs())
        assertFalse(
            "claude CLI session did not succeed (${agentOutput.status}): ${agentOutput.error}",
            agentOutput.status != AgentStatus.SUCCEEDED
        )
        refreshProjectTree()

        // --- Phase 4: the manifest/bindings the agent wrote must parse for real -------------
        val graphService = project.service<ProvenanceGraphService>()
        val graph = graphService.rebuild()
        assertTrue(
            "Agent should have declared at least one producer in .acadus/manifest.yaml",
            graph.producers.isNotEmpty()
        )
        val valueArtifacts = graph.producers.flatMap { it.artifacts }.filter { it.kind == ArtifactKind.VALUE }
        assertTrue(
            "Agent should have declared at least one VALUE artifact (e.g. accuracy)",
            valueArtifacts.isNotEmpty()
        )
        assertTrue("Manuscript should bind at least one declared artifact", graph.bindings.isNotEmpty())

        // --- Phase 5: nothing has run through Acadus yet -------------------------------------
        val detector = project.service<StalenessDetector>()
        assertTrue(
            "Everything should be NEVER_PRODUCED before the first regenerate",
            detector.allStale().all { it.reason == StaleReason.NEVER_PRODUCED }
        )

        // --- Phase 6: regenerate every declared producer for real -----------------------------
        val propagation = project.service<PropagationService>()
        for (producer in graph.producers) {
            val result = propagation.regenerateProducer(producer.id, EmptyProgressIndicator())
            assertEquals(
                "Producer '${producer.id}' failed:\n${result.executed.stderr}\n${result.executed.stdout}",
                0, result.executed.exitCode
            )
        }

        // --- Phase 7: staleness clears, grounding is clean, PDF actually compiles ------------
        assertTrue("Everything should be fresh after the first regenerate", detector.allStale().isEmpty())
        val grounding = project.service<ClaimGroundingService>().verifyValues()
        assertTrue("No grounding drift expected right after regeneration: $grounding", grounding.isEmpty())

        val compileResult = project.service<LaTeXCompilationService>().compile(EmptyProgressIndicator())
        assertTrue(
            "Manuscript should compile to a PDF:\n${compileResult.stdout}\n${compileResult.stderr}",
            compileResult.success
        )
        val pdf = File(projectDir, "paper/main.pdf")
        assertTrue("Expected a non-empty paper/main.pdf after compilation", pdf.exists() && pdf.length() > 0)

        // --- Phase 8: corrupt the tracked input so the retrained model's results change ------
        val irisFile = File(projectDir, "data/iris.csv")
        shuffleSpeciesColumn(irisFile)
        LocalFileSystem.getInstance().refreshAndFindFileByPath(irisFile.absolutePath)

        val staleAfterCorruption = detector.recomputeAfterChange(setOf("data/iris.csv"))
        assertTrue(
            "Corrupting a declared input should mark its artifacts stale",
            staleAfterCorruption.isNotEmpty()
        )

        // --- Phase 9: regenerate the affected producer(s) -> a real AI rewrite should fire ----
        val affectedProducerIds = graphService.graph().producers
            .filter { p -> p.inputs.any { it.endsWith("iris.csv") } }
            .map { it.id }
            .toSet()
            .ifEmpty { graphService.dependentsOf("data/iris.csv") }
        assertTrue("Expected at least one producer to depend on data/iris.csv", affectedProducerIds.isNotEmpty())

        val fingerprintService = com.jetbrains.acadus.engine.FingerprintService(project)
        val allProposedRewrites = affectedProducerIds.flatMap { producerId ->
            val producer = graphService.graph().producers.first { it.id == producerId }
            val valueArtifacts = producer.artifacts.filter { it.kind == ArtifactKind.VALUE }
            val oldRendered = valueArtifacts.associate { a ->
                a.id to graphService.bindingsForArtifact(a.id).map { it.renderedText }
            }

            val result = propagation.regenerateProducer(producerId, EmptyProgressIndicator())
            assertEquals(
                "Re-running '$producerId' with corrupted data should still execute successfully:\n${result.executed.stderr}",
                0, result.executed.exitCode
            )

            fingerprintService.invalidateCache()
            for (a in valueArtifacts) {
                val newValue = fingerprintService.extractFormattedValue(a)
                val changed = result.updatedArtifacts.firstOrNull { it.artifactId == a.id }?.changed
                println(
                    "DEBUG producer=$producerId artifact=${a.id} oldRendered=${oldRendered[a.id]} " +
                        "newValue=$newValue changed=$changed bindingsCount=${graphService.bindingsForArtifact(a.id).size}"
                )
            }
            println("DEBUG producer=$producerId proposedRewrites=${result.proposedRewrites.size}")
            result.proposedRewrites
        }
        assertTrue(
            "A drastically different value should produce at least one real AI rewrite proposal",
            allProposedRewrites.isNotEmpty()
        )

        // --- Phase 10: apply it exactly the way the UI would ----------------------------------
        val rewrite = allProposedRewrites.first()
        assertFalse(
            "The proposed rewrite should actually change the wording",
            rewrite.originalSentence == rewrite.proposedSentence
        )
        assertTrue("Applying the rewrite should succeed", RewriteApprovalFlow.applyRewrite(project, rewrite))

        val manuscriptText = File(projectDir, rewrite.manuscriptPath).readText()
        assertTrue(
            "Applied rewrite should be present in the manuscript",
            manuscriptText.contains(rewrite.proposedSentence)
        )
        assertTrue(
            "The \\acadusvalue{} macro must survive the rewrite so future regenerations still update it",
            manuscriptText.contains("\\acadusvalue{${rewrite.binding.artifactId}}")
        )
    }

    // --- helpers -----------------------------------------------------------------------------

    private fun resolveClaudeCliPath(): String =
        System.getenv("ACADUS_TEST_CLAUDE_CLI")?.takeIf { it.isNotBlank() }
            ?: AcadusSettings.getInstance().state.claudeCliExecutablePath.ifBlank { "claude" }

    private fun agentTimeoutMs(): Int =
        System.getenv("ACADUS_AGENT_TEST_TIMEOUT_MS")?.toIntOrNull() ?: DEFAULT_AGENT_TIMEOUT_MS

    private fun assumeAvailable(command: List<String>, label: String) {
        val available = try {
            val cmd = GeneralCommandLine(command)
                .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
            CapturingProcessHandler(cmd).runProcess(10_000).exitCode == 0
        } catch (_: Exception) {
            false
        }
        assumeTrue("$label is not available on this machine; skipping agent integration test", available)
    }

    /** An `implement` job with edit-and-run rights in the project: the full agentic session the scenario needs. */
    private fun runClaude(cliPath: String, prompt: String, timeoutMs: Int): com.jetbrains.acadus.agents.AgentResult =
        project.service<AgentService>().run(
            AgentJob(
                role = AgentRole.IMPLEMENT,
                kind = AgentKind.AGENTIC,
                prompt = prompt,
                workspace = projectDir,
                permissions = AgentPermissions(PermissionProfile.EDIT_AND_RUN),
                limits = AgentLimits(timeoutMs = timeoutMs.toLong()),
                executable = cliPath
            )
        )

    private fun refreshProjectTree() {
        VfsUtil.markDirtyAndRefresh(false, true, true, projectDir)
    }

    /**
     * Deterministic "corruption": shuffles the species column with a fixed seed so labels no
     * longer correspond to their real features -> a retrained model's accuracy should crater
     * to near chance level, without needing to know anything about the agent's training script.
     *
     * A plain rotate-by-one is NOT enough here: iris.csv is sorted in contiguous per-species
     * blocks, so rotating within a block just reassigns the same label to the next row of the
     * same species — only the ~3 block-boundary rows actually flip, accuracy barely moves, and
     * existing report prose stays roughly true (confirmed empirically: rotation only dropped
     * test accuracy 97% -> 83%, and the real rewrite call correctly declined to touch a
     * still-mostly-true sentence). A full shuffle mislabels virtually every row.
     */
    private fun shuffleSpeciesColumn(csv: File) {
        val lines = csv.readLines()
        val header = lines.first().split(",")
        val speciesIdx = header.indexOf("species")
        val rows = lines.drop(1).filter { it.isNotBlank() }.map { it.split(",").toMutableList() }
        val shuffled = rows.map { it[speciesIdx] }.shuffled(kotlin.random.Random(42))
        rows.forEachIndexed { i, row -> row[speciesIdx] = shuffled[i] }
        csv.writeText((listOf(header.joinToString(",")) + rows.map { it.joinToString(",") }).joinToString("\n") + "\n")
    }
}
