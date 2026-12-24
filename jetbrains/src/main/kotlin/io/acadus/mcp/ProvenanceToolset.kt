package io.acadus.mcp

import com.intellij.mcpserver.McpToolset
import com.intellij.mcpserver.annotations.McpDescription
import com.intellij.mcpserver.annotations.McpTool
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import io.acadus.engine.kb.KnowledgeBaseService
import io.acadus.adapters.OverleafSyncAdapter
import io.acadus.engine.AcadusProjectDetector
import io.acadus.engine.ClaimGroundingService
import io.acadus.engine.FingerprintService
import io.acadus.engine.ProvenanceGraphService
import io.acadus.engine.StalenessDetector
import io.acadus.engine.latex.LaTeXPdfSyncService
import io.acadus.engine.latex.LaTeXProjectService
import io.acadus.model.ArtifactDecl
import io.acadus.model.Binding
import io.acadus.model.Fingerprint
import io.acadus.model.RunRecords
import io.acadus.settings.AcadusProjectSettings
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File

@Serializable
data class OnboardingStatus(
    val initialized: Boolean,
    val producerRegistered: Boolean,
    val valueBound: Boolean,
    val regenerated: Boolean,
    val rewriteApproved: Boolean,
    val pdfCompiled: Boolean
)

@Serializable
data class StaleArtifactInfo(val artifactId: String, val producerId: String?, val reason: String)

@Serializable
data class KnowledgeBaseSummary(val path: String, val papers: Int, val openProposals: Int, val agentsConnected: Boolean)

@Serializable
data class AcadusStatus(
    val acadusEnabled: Boolean,
    val projectDir: String,
    val manifestPath: String,
    val manuscriptRoot: String,
    val rootDocument: String?,
    val paperTemplate: String,
    val producerCount: Int,
    val artifactCount: Int,
    val bindingCount: Int,
    val staleArtifacts: List<StaleArtifactInfo>,
    val problems: List<String>,
    val pdfCurrent: Boolean?,
    val overleafConnected: Boolean,
    val pendingRewrites: Int,
    val onboarding: OnboardingStatus,
    val nextSteps: List<String>,
    /** The literature knowledge base, when the project has one; acadus_kb_status has the details. */
    val knowledgeBase: KnowledgeBaseSummary? = null,
    /** How the manuscript's text rules stand; null when Acadus is not enabled. acadus_check_rules has the details. */
    val textRules: RuleCounts? = null
)

@Serializable
data class BindingInfo(val artifactId: String, val file: String, val line: Int?, val renderedText: String? = null)

@Serializable
data class ArtifactInfo(
    val id: String,
    val kind: String,
    val path: String,
    val selector: String?,
    val format: String?,
    val producerId: String,
    val status: String,
    val currentValue: String?,
    val bindings: List<BindingInfo>,
    val bindingSnippet: String
)

@Serializable
data class LastProduced(val commit: String?, val at: String?, val dirtyWorkingTree: Boolean)

@Serializable
data class ProducerInfo(
    val id: String,
    val script: String,
    val interpreter: String,
    val inputs: List<String>,
    val args: List<String>,
    val env: Map<String, String>,
    val cwd: String?,
    val artifactIds: List<String>,
    val downstreamProducers: List<String>,
    val lastProduced: LastProduced?,
    val staleArtifacts: List<String>,
    /** `python`, `command`, or another runner kind of a version 2 manifest. */
    val runKind: String = "python",
    /** The producer's default target (manifest version 2), if it declares one. */
    val target: String? = null,
    /** The names of the declared parameters (manifest version 2). */
    val paramNames: List<String> = emptyList()
)

@Serializable
data class InputHash(val path: String, val currentHash: String)

@Serializable
data class FreshnessReport(
    val producerId: String,
    val inputs: List<InputHash>,
    val inputsHashMatches: Boolean,
    val recordedInputsHash: String?,
    val currentInputsHash: String,
    val artifacts: List<StaleArtifactInfo>,
    val lastProduced: LastProduced?
)

@Serializable
data class UnboundArtifact(val artifactId: String, val path: String)

@Serializable
data class BindingsReport(
    val bindings: List<BindingInfo>,
    val unboundArtifacts: List<UnboundArtifact>,
    val unknownIds: List<BindingInfo>
)

@Serializable
data class ValueMismatch(val artifactId: String, val file: String, val line: Int?, val expected: String, val actual: String)

@Serializable
data class RunInfo(
    val runId: String,
    val producerId: String,
    /** The command's exit code; null while the run is queued or running, or when it never started. */
    val exitCode: Int?,
    /** queued, running, finished, failed, cancelled, or lost. */
    val state: String,
    /** built-in (this plugin) or acadus-exp. */
    val runner: String,
    /** The kind of the run's environment (bare, venv, docker, ...), when the record has one. */
    val environmentKind: String?,
    val succeeded: Boolean,
    val timestamp: String?,
    val durationMs: Long?,
    val timedOut: Boolean,
    val cancelled: Boolean,
    val hasStdout: Boolean,
    val hasStderr: Boolean
)

// The MCP server builds output schemas from object properties, so list results are wrapped.
@Serializable
data class ArtifactList(val artifacts: List<ArtifactInfo>)

@Serializable
data class ProducerList(val producers: List<ProducerInfo>)

@Serializable
data class ValueMismatches(val mismatches: List<ValueMismatch>)

@Serializable
data class RunList(val runs: List<RunInfo>)

/** Read-only views over the provenance graph that the tool window, gutter and dialogs show a human. */
internal class ProvenanceOps(private val project: Project) {

    private val graphService get() = project.service<ProvenanceGraphService>()
    private val detector get() = project.service<StalenessDetector>()

    fun status(reindex: Boolean): AcadusStatus {
        val baseDir = project.baseDirFile()
        val enabled = AcadusProjectDetector.isEnabled(baseDir)
        if (enabled && reindex) project.rebuildGraph()

        val graph = graphService.graph()
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        val latex = project.service<LaTeXProjectService>()
        val rootDoc = ReadAction.compute<String?, Exception> {
            latex.findRootDocument()?.let { project.relativize(File(it.path)) }
        }
        val stale = if (enabled) staleArtifacts() else emptyList()
        val kbService = KnowledgeBaseService.getInstance(project)
        val kb = kbService.status().takeIf { it.present }
        val pending = AcadusMcpSession.getInstance(project).pendingRewrites().size
        val pdfCurrent = if (rootDoc == null) null else project.service<LaTeXPdfSyncService>().isPdfCurrent()
        val onboarding = OnboardingStatus(
            initialized = File(baseDir, ".acadus/manifest.yaml").exists(),
            producerRegistered = graph.producers.isNotEmpty(),
            valueBound = graph.bindings.isNotEmpty(),
            regenerated = ps.onboardingPropagated,
            rewriteApproved = ps.onboardingApproved,
            pdfCompiled = ps.onboardingCompiled
        )

        val textRules = if (enabled) TextRulesOps(project).counts() else null

        val nextSteps = buildList {
            if (!enabled) {
                add("Call acadus_initialize_project to scaffold this repository as an Acadus project.")
                return@buildList
            }
            if (graph.producers.isEmpty()) add("Register a producer script with acadus_register_producer (acadus_detect_artifacts suggests its outputs).")
            if (graph.producers.isNotEmpty() && graph.bindings.isEmpty()) add("Bind artifacts in the manuscript: see bindingSnippet in acadus_list_artifacts, or acadus_bind_figure.")
            if (stale.isNotEmpty()) add("${stale.size} artifact(s) are stale: acadus_regenerate_all_stale reruns their producers in dependency order.")
            if (pending > 0) add("$pending proposed prose rewrite(s) await review: acadus_list_pending_rewrites.")
            textRules?.let { rules ->
                if (rules.broken > 0) add("${rules.broken} claim(s) in the text contradict the values: acadus_check_rules lists them.")
                if (rules.needsReview > 0) add("${rules.needsReview} text rule(s) wait for the person's review: acadus_check_rules lists them, acadus_accept_rules asks the person.")
                val untestable = rules.cannotCheck + rules.invalid
                if (untestable > 0) add("$untestable text rule(s) cannot be tested: acadus_check_rules says why.")
            }
            if (pdfCurrent == false) add("The PDF is out of date with the manuscript: acadus_compile_manuscript.")
            if (graphService.problems.isNotEmpty()) add("Fix the problems listed above; acadus_status with reindex=true rechecks them.")
            if (kb != null && !kb.agentsConnected) add("Claude Code is not connected to the literature knowledge base: acadus_kb_connect_agents.")
        }

        return AcadusStatus(
            acadusEnabled = enabled,
            projectDir = baseDir.path,
            manifestPath = ".acadus/manifest.yaml",
            manuscriptRoot = ps.manuscriptRoot.ifBlank { "paper/" },
            rootDocument = rootDoc,
            paperTemplate = AcadusProjectSettings.getInstance(project).paperTemplate(),
            producerCount = graph.producers.size,
            artifactCount = graph.producers.sumOf { it.artifacts.size },
            bindingCount = graph.bindings.size,
            staleArtifacts = stale,
            problems = graphService.problems.map { p -> p.path?.let { "${p.message} ($it)" } ?: p.message },
            pdfCurrent = pdfCurrent,
            overleafConnected = project.service<OverleafSyncAdapter>().isConfigured(),
            pendingRewrites = pending,
            onboarding = onboarding,
            knowledgeBase = kb?.let { KnowledgeBaseSummary(kbService.displayPath(it.root), it.papers, it.openProposals, it.agentsConnected) },
            nextSteps = nextSteps,
            textRules = textRules
        )
    }

    fun staleArtifacts(): List<StaleArtifactInfo> =
        detector.allStale().map { StaleArtifactInfo(it.artifactId, graphService.producerForArtifact(it.artifactId)?.id, it.reason.wireName()) }

    fun listArtifacts(producerId: String?, staleOnly: Boolean): List<ArtifactInfo> {
        project.requireAcadusProject()
        val producers = graphService.graph().producers
        if (producerId != null && producers.none { it.id == producerId }) toolError(unknownProducer(producerId))
        val fingerprints = FingerprintService(project)
        return producers.filter { producerId == null || it.id == producerId }.flatMap { producer ->
            producer.artifacts.mapNotNull { artifact ->
                val status = detector.statusFor(artifact.id, fresh = true).reason
                if (staleOnly && status == io.acadus.model.StaleReason.NONE) return@mapNotNull null
                ArtifactInfo(
                    id = artifact.id,
                    kind = artifact.kind.wireName(),
                    path = artifact.path,
                    selector = artifact.selector,
                    format = artifact.format,
                    producerId = producer.id,
                    status = status.wireName(),
                    currentValue = fingerprints.extractFormattedValue(artifact),
                    bindings = graphService.bindingsForArtifact(artifact.id).map { bindingInfo(it) },
                    bindingSnippet = bindingSnippet(artifact)
                )
            }
        }
    }

    fun listProducers(): List<ProducerInfo> {
        project.requireAcadusProject()
        val graph = graphService.graph()
        val dag = graphService.producerDag()
        return graph.producers.map { producer ->
            ProducerInfo(
                id = producer.id,
                script = producer.runSummary,
                interpreter = producer.interpreter,
                inputs = producer.inputs,
                args = producer.args,
                env = producer.env,
                cwd = producer.cwd,
                artifactIds = producer.artifacts.map { it.id },
                downstreamProducers = dag[producer.id].orEmpty().sorted(),
                lastProduced = graph.fingerprints[producer.id]?.let { lastProduced(it) },
                staleArtifacts = producer.artifacts.map { it.id }
                    .filter { detector.statusFor(it, fresh = true).reason != io.acadus.model.StaleReason.NONE },
                runKind = producer.runKind,
                target = producer.target,
                paramNames = producer.params?.keys?.sorted().orEmpty()
            )
        }
    }

    /** Same checks as the Explain Freshness dialog, so the agent and the user see one answer. */
    fun explainFreshness(producerId: String): FreshnessReport {
        project.requireAcadusProject()
        val graph = graphService.graph()
        val producer = graph.producers.firstOrNull { it.id == producerId } ?: toolError(unknownProducer(producerId))
        val fingerprint = graph.fingerprints[producerId]
        val fingerprints = FingerprintService(project)
        val baseDir = project.baseDirFile()

        val inputPaths = buildList {
            addAll(producer.inputs.filter { path -> !path.any { c -> c == '*' || c == '?' || c == '[' } })
            if (producer.script.isNotEmpty() && producer.script !in producer.inputs) add(producer.script)
        }.sorted()
        val inputs = inputPaths.map { path ->
            val vf = com.intellij.openapi.vfs.LocalFileSystem.getInstance().findFileByIoFile(File(baseDir, path))
            InputHash(path, if (vf != null && vf.exists()) fingerprints.contentHash(vf) else "missing")
        }

        // Under the rules that recorded the fingerprint, as StalenessDetector checks it.
        val currentInputsHash = fingerprints.currentInputsHash(producer, fingerprint?.fingerprintVersion ?: FingerprintService.VERSION)
        val recorded = fingerprint?.inputsHash
        val matches = fingerprint != null && fingerprints.inputsHashMatches(producer, fingerprint)

        return FreshnessReport(
            producerId = producerId,
            inputs = inputs,
            inputsHashMatches = matches,
            recordedInputsHash = recorded,
            currentInputsHash = currentInputsHash,
            artifacts = producer.artifacts.map {
                StaleArtifactInfo(it.id, producerId, detector.statusFor(it.id, fresh = true).reason.wireName())
            },
            lastProduced = fingerprint?.let { lastProduced(it) }
        )
    }

    fun listBindings(): BindingsReport {
        project.requireAcadusProject()
        val graph = graphService.graph()
        val declared: List<ArtifactDecl> = graph.producers.flatMap { it.artifacts }
        val knownIds = declared.map { it.id }.toSet()
        return BindingsReport(
            bindings = graph.bindings.filter { it.artifactId in knownIds }.map { bindingInfo(it) },
            unboundArtifacts = declared.filter { graphService.bindingsForArtifact(it.id).isEmpty() }
                .map { UnboundArtifact(it.id, it.path) },
            unknownIds = graph.bindings.filter { it.artifactId !in knownIds }.map { bindingInfo(it) }
        )
    }

    fun verifyValues(): List<ValueMismatch> {
        project.requireAcadusProject()
        return project.service<ClaimGroundingService>().verifyValues().map {
            ValueMismatch(it.binding.artifactId, it.binding.manuscriptPath, project.lineOf(it.binding.manuscriptPath, it.binding.startOffset), it.expected, it.actual)
        }
    }

    fun listRuns(producerId: String?, limit: Int): List<RunInfo> {
        project.requireAcadusProject()
        val runsDir = runsDir()
        val files = runsDir.listFiles { f -> f.extension == "json" } ?: return emptyList()
        return files.mapNotNull { f -> runCatching { f to RunRecords.parse(f.readText(), f.nameWithoutExtension) }.getOrNull() }
            .filter { (_, record) -> producerId == null || record.producerId == producerId }
            .sortedByDescending { (_, record) -> record.timestamp ?: "" }
            .take(limit.coerceIn(1, 200))
            .map { (file, r) ->
                RunInfo(
                    runId = file.nameWithoutExtension,
                    producerId = r.producerId,
                    exitCode = r.exitCode,
                    state = r.state,
                    runner = r.runner,
                    environmentKind = r.environmentIdentity?.kind,
                    succeeded = r.isFinished,
                    timestamp = r.timestamp,
                    durationMs = r.durationMs,
                    timedOut = r.timedOut,
                    cancelled = r.cancelled,
                    hasStdout = r.stdoutFile != null && File(runsDir, r.stdoutFile).exists(),
                    hasStderr = r.stderrFile != null && File(runsDir, r.stderrFile).exists()
                )
            }
    }

    fun readRunLog(runId: String, stream: String, maxChars: Int): String {
        project.requireAcadusProject()
        if (runId.contains('/') || runId.contains('\\') || runId.contains("..")) toolError("Invalid run id '$runId'.")
        val recordFile = File(runsDir(), "$runId.json")
        if (!recordFile.exists()) toolError("No run '$runId'. acadus_list_runs lists run ids.")
        val record = runCatching { RunRecords.parse(recordFile.readText(), runId) }.getOrElse { toolError("Run '$runId' has no readable record: ${it.message}") }
        val name = when (stream.lowercase()) {
            "stdout" -> record.stdoutFile
            "stderr" -> record.stderrFile
            else -> toolError("Unknown stream '$stream'. Use 'stdout' or 'stderr'.")
        } ?: return ""
        val file = File(runsDir(), name)
        return if (file.exists()) file.readText().tail(maxChars.coerceAtLeast(100)) else ""
    }

    private fun runsDir() = File(project.baseDirFile(), ".acadus/runs")

    private fun bindingInfo(binding: Binding) = BindingInfo(
        artifactId = binding.artifactId,
        file = binding.manuscriptPath,
        line = project.lineOf(binding.manuscriptPath, binding.startOffset),
        renderedText = binding.renderedText
    )

    private fun lastProduced(fp: Fingerprint) = LastProduced(fp.producedAtCommit, fp.producedAtIso, fp.producedDirty)

    private companion object {
        val json = Json { ignoreUnknownKeys = true }
    }
}

internal fun unknownProducer(id: String) = "Unknown producer '$id'. acadus_list_producers lists the declared producers."

class AcadusProvenanceToolset : McpToolset {

    @McpTool(name = "acadus_status")
    @McpDescription(
        "Overview of the Acadus research project open in the IDE: whether it is initialized, the " +
        "manifest and manuscript locations, producer/artifact/binding counts, stale artifacts, " +
        "manifest and binding problems, whether the PDF matches the manuscript, Overleaf " +
        "connection, pending prose rewrites, onboarding progress, the literature knowledge base, and " +
        "suggested next steps. " +
        "Start here. Acadus links Python scripts (producers) to their outputs (artifacts: figures " +
        "and values) and to where the LaTeX manuscript uses them (bindings), and tracks staleness."
    )
    suspend fun status(
        @McpDescription("Rebuild the provenance graph from the manifest, run records and .tex files first (what the Reindex action does).")
        reindex: Boolean = false
    ): AcadusStatus = acadusCall { ProvenanceOps(it).status(reindex) }

    @McpTool(name = "acadus_list_artifacts")
    @McpDescription(
        "Lists declared artifacts with their producer, freshness status (fresh, input_changed, " +
        "output_missing, never_produced, value_mismatch, output_drifted, fingerprint_version), current formatted value " +
        "for value artifacts, every manuscript binding (file and line), and the LaTeX snippet that " +
        "binds the artifact."
    )
    suspend fun listArtifacts(
        @McpDescription("Only artifacts of this producer.") producerId: String? = null,
        @McpDescription("Only artifacts that are not fresh.") staleOnly: Boolean = false
    ): ArtifactList = acadusCall { ArtifactList(ProvenanceOps(it).listArtifacts(producerId, staleOnly)) }

    @McpTool(name = "acadus_list_producers")
    @McpDescription(
        "Lists producers (scripts that generate artifacts) with their script, interpreter, inputs, " +
        "args, env, artifacts, downstream producers in the dependency graph, the commit and time " +
        "they last produced, and which of their artifacts are stale."
    )
    suspend fun listProducers(): ProducerList = acadusCall { ProducerList(ProvenanceOps(it).listProducers()) }

    @McpTool(name = "acadus_explain_freshness")
    @McpDescription(
        "Explains why a producer's artifacts are fresh or stale: current hash of each input file " +
        "and the script, whether the combined inputs hash matches the one recorded at the last " +
        "run, and each artifact's status."
    )
    suspend fun explainFreshness(
        @McpDescription("Producer id.") producerId: String
    ): FreshnessReport = acadusCall { ProvenanceOps(it).explainFreshness(producerId) }

    @McpTool(name = "acadus_list_bindings")
    @McpDescription(
        "Lists manuscript bindings (\\acadusvalue{id} macros and '% acadus:figure id=X' comments) " +
        "with file and line, declared artifacts that nothing in the manuscript binds yet, and " +
        "bindings whose id is not declared in the manifest."
    )
    suspend fun listBindings(): BindingsReport = acadusCall { ProvenanceOps(it).listBindings() }

    @McpTool(name = "acadus_verify_values")
    @McpDescription(
        "Claim grounding: compares each value artifact's current output against the text last " +
        "propagated into the manuscript and lists every binding where they disagree."
    )
    suspend fun verifyValues(): ValueMismatches = acadusCall { ValueMismatches(ProvenanceOps(it).verifyValues()) }

    @McpTool(name = "acadus_list_runs")
    @McpDescription("Run history of producer scripts, newest first, as shown in the Runs tab: each run's state (queued, running, finished, failed, cancelled, lost), runner, and environment kind.")
    suspend fun listRuns(
        @McpDescription("Only runs of this producer.") producerId: String? = null,
        @McpDescription("Maximum number of runs, 1 to 200.") limit: Int = 20
    ): RunList = acadusCall { RunList(ProvenanceOps(it).listRuns(producerId, limit)) }

    @McpTool(name = "acadus_read_run_log")
    @McpDescription("Returns the tail of a recorded run's stdout or stderr.")
    suspend fun readRunLog(
        @McpDescription("Run id from acadus_list_runs.") runId: String,
        @McpDescription("'stderr' or 'stdout'.") stream: String = "stderr",
        @McpDescription("Maximum characters to return, taken from the end.") maxChars: Int = 20000
    ): String = acadusCall { ProvenanceOps(it).readRunLog(runId, stream, maxChars) }
}
