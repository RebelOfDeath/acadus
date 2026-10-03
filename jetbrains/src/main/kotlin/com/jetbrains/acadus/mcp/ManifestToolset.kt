package com.jetbrains.acadus.mcp

import com.intellij.mcpserver.McpToolset
import com.intellij.mcpserver.annotations.McpDescription
import com.intellij.mcpserver.annotations.McpTool
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.psi.PsiDocumentManager
import com.intellij.psi.PsiManager
import com.jetbrains.acadus.engine.ManifestWriteService
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.PythonArtifactHeuristics
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.Producer
import com.jetbrains.python.psi.PyFile
import kotlinx.serialization.Serializable

@Serializable
data class ArtifactSpec(
    val id: String,
    val kind: String,
    val path: String,
    val selector: String? = null,
    val format: String? = null
)

@Serializable
data class DetectedArtifact(val suggestedId: String, val kind: String, val path: String, val line: Int?)

@Serializable
data class DetectedArtifacts(val script: String, val artifacts: List<DetectedArtifact>)

@Serializable
data class ManifestWriteReport(
    val producerId: String,
    val createdProducer: Boolean,
    val addedArtifactIds: List<String>,
    val bindingSnippets: Map<String, String>,
    val problems: List<String>
)

/** Writes to `.acadus/manifest.yaml` the way Declare Artifact and Register Producer do. */
internal class ManifestOps(private val project: Project) {

    private val graphService get() = project.service<ProvenanceGraphService>()

    fun detectArtifacts(script: String): DetectedArtifacts {
        val file = project.resolveInProject(script)
        if (!file.isFile) toolError("Script '$script' does not exist.")
        if (file.extension != "py") toolError("Output detection only understands Python scripts; '$script' is not a .py file.")
        val vf = LocalFileSystem.getInstance().refreshAndFindFileByIoFile(file) ?: toolError("Script '$script' is not visible to the IDE.")
        val detected = ReadAction.compute<List<DetectedArtifact>, Exception> {
            val pyFile = PsiManager.getInstance(project).findFile(vf) as? PyFile ?: return@compute emptyList()
            val document = PsiDocumentManager.getInstance(project).getDocument(pyFile)
            PythonArtifactHeuristics.candidatesInFile(pyFile).map { candidate ->
                DetectedArtifact(
                    suggestedId = candidate.suggestedId,
                    kind = candidate.kind.wireName(),
                    path = candidate.path,
                    line = document?.getLineNumber(candidate.callElement.textOffset)?.plus(1)
                )
            }
        }
        return DetectedArtifacts(project.relativize(file), detected.distinctBy { it.path })
    }

    fun declareArtifact(
        script: String,
        artifact: ArtifactSpec,
        producerId: String?,
        extraInputs: List<String>
    ): ManifestWriteReport {
        project.requireAcadusProject()
        val scriptPath = existingScript(script)
        val decl = artifact.toDecl()
        val before = artifactIdsOf(producerId ?: scriptPath.substringAfterLast('/').removeSuffix(".py"))
        val outcome = project.service<ManifestWriteService>().declareArtifact(scriptPath, producerId, decl, extraInputs)
        return report(outcome, before)
    }

    fun registerProducer(
        script: String,
        producerId: String?,
        artifacts: List<ArtifactSpec>?,
        inputs: List<String>,
        interpreter: String?
    ): ManifestWriteReport {
        project.requireAcadusProject()
        val scriptPath = existingScript(script)
        val decls = artifacts?.map { it.toDecl() }
            ?: detectArtifacts(scriptPath).artifacts.map { ArtifactDecl(it.suggestedId, parseArtifactKind(it.kind), it.path) }
        if (decls.isEmpty()) {
            toolError("No outputs were detected in '$scriptPath'. Pass the artifacts explicitly (id, kind, path, and a selector for values).")
        }
        val id = producerId?.takeIf { it.isNotBlank() } ?: scriptPath.substringAfterLast('/').removeSuffix(".py")
        val before = artifactIdsOf(id)
        val producer = Producer(
            id = id,
            script = scriptPath,
            interpreter = interpreter?.takeIf { it.isNotBlank() } ?: "project",
            inputs = inputs,
            artifacts = decls
        )
        val outcome = project.service<ManifestWriteService>().registerProducer(producer)
        return report(outcome, before)
    }

    private fun report(outcome: ManifestWriteService.WriteOutcome, before: Set<String>): ManifestWriteReport {
        // The service only schedules an asynchronous rebuild; the agent's next call should see the write.
        project.rebuildGraph()
        val added = graphService.graph().producers.firstOrNull { it.id == outcome.producerId }
            ?.artifacts.orEmpty().filter { it.id !in before }
        return ManifestWriteReport(
            producerId = outcome.producerId,
            createdProducer = outcome.created,
            addedArtifactIds = added.map { it.id },
            bindingSnippets = added.associate { it.id to bindingSnippet(it) },
            problems = outcome.problems + graphService.problems.map { it.message }
        )
    }

    private fun artifactIdsOf(producerId: String): Set<String> =
        graphService.graph().producers.firstOrNull { it.id == producerId }?.artifacts.orEmpty().map { it.id }.toSet()

    private fun existingScript(script: String): String {
        val file = project.resolveInProject(script)
        if (!file.isFile) toolError("Script '$script' does not exist.")
        return project.relativize(file)
    }

    private fun ArtifactSpec.toDecl(): ArtifactDecl {
        if (!Regex("[A-Za-z0-9_]+").matches(id)) toolError("Artifact id '$id' may only contain letters, digits and underscores (the manuscript macros only match those).")
        return ArtifactDecl(id, parseArtifactKind(kind), path, selector?.takeIf { it.isNotBlank() }, format?.takeIf { it.isNotBlank() })
    }
}

class AcadusManifestToolset : McpToolset {

    @McpTool(name = "acadus_detect_artifacts")
    @McpDescription(
        "Scans a Python script for calls that write outputs (savefig, to_csv, json.dump and similar " +
        "with a relative path literal) and suggests artifact ids and kinds, as Register Producer does. " +
        "Detection is name-based: review the suggestions before registering them."
    )
    suspend fun detectArtifacts(
        @McpDescription("Project-relative path of the Python script.") script: String
    ): DetectedArtifacts = acadusCall { ManifestOps(it).detectArtifacts(script) }

    @McpTool(name = "acadus_declare_artifact")
    @McpDescription(
        "Declares one artifact in .acadus/manifest.yaml under the producer for a script, creating the " +
        "producer if needed. A value artifact needs a selector into its output file: '\$.key.sub[0]' " +
        "for JSON, or 'csv:col=<name|index>,row=<index|last>' for CSV. An optional format ('.2f', " +
        "'.1%', or a printf pattern) controls how the value is rendered. Returns the snippet that binds " +
        "the artifact in the manuscript."
    )
    suspend fun declareArtifact(
        @McpDescription("Project-relative path of the producing script.") script: String,
        @McpDescription("Artifact id: letters, digits and underscores.") artifactId: String,
        @McpDescription("'figure' or 'value'.") kind: String,
        @McpDescription("Project-relative path of the output file the script writes.") path: String,
        @McpDescription("Producer id; defaults to the script's file name without extension.") producerId: String? = null,
        @McpDescription("Selector into the output file, required for value artifacts.") selector: String? = null,
        @McpDescription("Display format for value artifacts.") format: String? = null,
        @McpDescription("Extra input files or globs of the producer, used only when the producer is new.") extraInputs: List<String> = emptyList()
    ): ManifestWriteReport = acadusCall {
        ManifestOps(it).declareArtifact(script, ArtifactSpec(artifactId, kind, path, selector, format), producerId, extraInputs)
    }

    @McpTool(name = "acadus_register_producer")
    @McpDescription(
        "Registers a script as a producer in .acadus/manifest.yaml with its artifacts. Without explicit " +
        "artifacts, registers every output acadus_detect_artifacts finds. For an existing producer id, " +
        "only the artifacts are merged in. To set args, env or cwd, edit manifest.yaml directly."
    )
    suspend fun registerProducer(
        @McpDescription("Project-relative path of the script.") script: String,
        @McpDescription("Producer id; defaults to the script's file name without extension.") producerId: String? = null,
        @McpDescription("Artifacts to declare; omit to use the detected outputs.") artifacts: List<ArtifactSpec>? = null,
        @McpDescription("Input files or globs whose changes make the artifacts stale.") inputs: List<String> = emptyList(),
        @McpDescription("Interpreter path; omit to use the project's Python SDK.") interpreter: String? = null
    ): ManifestWriteReport = acadusCall { ManifestOps(it).registerProducer(script, producerId, artifacts, inputs, interpreter) }
}
