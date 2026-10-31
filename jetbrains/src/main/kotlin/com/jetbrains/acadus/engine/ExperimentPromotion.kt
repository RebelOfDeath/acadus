package com.jetbrains.acadus.engine

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.components.service
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import com.jetbrains.acadus.adapters.exp.ExperimentService
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.ArtifactKind
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.File
import java.util.Locale

/** Why a promotion or an update did not happen; the message is for the person. */
class ExperimentPromotionException(message: String) : Exception(message)

/** What was asked: a configuration's statistic from the aggregate ([runId] null), or one run's value ([runId] set). */
data class PromotionRequest(
    val experimentId: String,
    val metric: String,
    val configId: String? = null,
    val stat: String = "mean",
    val runId: String? = null,
    /** A `format` for the value (`%.3f`); null uses [DEFAULT_FORMAT] for a statistic and none for a count. */
    val format: String? = null
) {
    companion object { const val DEFAULT_FORMAT = "%.3f" }
}

data class PromotionResult(
    val artifactId: String,
    val producerId: String,
    /** `\acadusvalue{id}`, to paste when nothing was inserted. */
    val snippet: String,
    /** True when the macro was inserted into the open `.tex` file. */
    val inserted: Boolean,
    val problems: List<String>
)

/**
 * Promotes a number from an experiment into the manuscript: an aggregate's statistic of one
 * configuration, or one run's value. The binding the plugin's model supports is a value artifact
 * on a manifest producer, `<experiment>_summary`, whose `run:` is `acadus-exp experiment aggregate ID`:
 *
 * - an aggregate statistic reads `.acadus/experiments/<id>/aggregate.json` with the selector
 *   `$.by_id.<configuration id>.<metric>.<stat>` (the binding acadus-exp documents),
 * - a run's value reads `.acadus/experiments/<id>/runs/<run id>.json`, a small file this class
 *   writes from the experiment's state (the run, its configuration, seed, commit, and values) so
 *   that the value stays the one of that run, with the selector `$.values.<metric>`.
 *
 * Regenerating the producer runs `experiment aggregate`, which refreshes the aggregate values.
 * [updateToLatest] is the fix for a binding that [ExperimentSupersession] reports as superseded.
 */
open class ExperimentPromotion(private val project: Project) {

    private val root: File get() = File(project.basePath ?: throw ExperimentPromotionException("This project has no base directory on disk."))

    /** The open editor of a `.tex` file, or null. */
    fun currentTexEditor(): Editor? = FileEditorManager.getInstance(project).selectedTextEditor
        ?.takeIf { it.virtualFile?.extension?.lowercase() == "tex" }

    /**
     * Declares the value, inserts `\acadusvalue{id}` at the caret of [editor] (when it is given),
     * and adopts the outputs, so the value has a fingerprint and the generated values file has it.
     * Runs blocking, off the EDT.
     */
    fun promote(request: PromotionRequest, editor: Editor?, indicator: ProgressIndicator = EmptyProgressIndicator()): PromotionResult {
        val decl = prepare(request)
        val producerId = ExperimentPaths.summaryProducerId(request.experimentId)
        val outcome = project.service<ManifestWriteService>().declareExperimentValue(
            producerId,
            mapOf("kind" to "command", "argv" to listOf("acadus-exp", "experiment", "aggregate", request.experimentId)),
            listOf(ExperimentPaths.experimentFile(request.experimentId)),
            decl
        )
        syncRebuild()
        val snippet = "\\acadusvalue{${outcome.artifactId}}"
        val inserted = editor != null && insertAtCaret(editor, snippet)
        syncRebuild()
        project.service<PropagationService>().propagateOnly(outcome.producerId, indicator)
        return PromotionResult(outcome.artifactId, outcome.producerId, snippet, inserted, outcome.problems)
    }

    /** Checks the request against the files and returns the artifact to declare; writes the pinned-run file for a run. */
    private fun prepare(request: PromotionRequest): ArtifactDecl {
        val id = request.experimentId
        if (request.runId == null) {
            val configId = request.configId ?: throw ExperimentPromotionException("Choose a configuration.")
            val aggregate = AggregateFile.read(root, id)
                ?: throw ExperimentPromotionException("Experiment '$id' has no aggregate yet. Aggregate it first (it writes ${ExperimentPaths.aggregateFile(id)}).")
            val config = aggregate.configuration(configId) ?: throw ExperimentPromotionException("The aggregate has no configuration '$configId'. Aggregate again.")
            val stats = config.metrics[request.metric] ?: throw ExperimentPromotionException("The aggregate has no metric '${request.metric}' for ${config.key}.")
            val value = when (request.stat) {
                "mean" -> stats.mean; "std" -> stats.std; "min" -> stats.min; "max" -> stats.max
                "n" -> stats.n.toDouble()
                else -> throw ExperimentPromotionException("Unknown statistic '${request.stat}'. Use mean, std, min, max, or n.")
            }
            if (value == null) {
                throw ExperimentPromotionException(
                    if (request.stat == "std") "The standard deviation of ${config.key} is not defined: ${request.metric} has ${stats.n} value${if (stats.n == 1) "" else "s"}."
                    else "${config.key} has no number for ${request.metric}: no finished run produced one."
                )
            }
            val format = formatFor(request, value)
            return ArtifactDecl(
                ExperimentPaths.artifactId(id, configId, request.metric, request.stat), ArtifactKind.VALUE,
                ExperimentPaths.aggregateFile(id), "\$.by_id.$configId.${request.metric}.${request.stat}", format
            )
        }
        val item = ExperimentState.items(root, id).firstOrNull { it.runId == request.runId }
            ?: throw ExperimentPromotionException("Run '${request.runId}' is not a run that counts in experiment '$id' now (see its state), so its value is not available.")
        val value = item.values[request.metric]
            ?: throw ExperimentPromotionException("Run '${request.runId}' has no number for '${request.metric}'.")
        writePinnedRun(id, item, request.runId, formatFor(request, value))
        return ArtifactDecl(
            ExperimentPaths.artifactId(id, item.configId ?: "run${item.index}", request.metric, item.seed?.let { "seed$it" } ?: "run"),
            ArtifactKind.VALUE, ExperimentPaths.pinnedRunFile(id, request.runId), "\$.values.${request.metric}", formatFor(request, value)
        )
    }

    private fun formatFor(request: PromotionRequest, value: Double): String? {
        val format = request.format?.takeIf { it.isNotBlank() } ?: if (request.stat == "n") null else PromotionRequest.DEFAULT_FORMAT
        if (format != null) {
            try { JsonSelector.formatValueStrict(String.format(Locale.ROOT, "%s", value), format) }
            catch (e: UnsupportedFormatException) { throw ExperimentPromotionException(e.message ?: "Unsupported format") }
        }
        return format
    }

    private fun writePinnedRun(experimentId: String, item: StateItem, runId: String, @Suppress("UNUSED_PARAMETER") format: String?) {
        val record = ExperimentSupersession.finishedRuns(root, experimentId).firstOrNull { it.runId == runId }
        val json = buildJsonObject {
            put("format", ExperimentPaths.PINNED_FORMAT)
            put("experiment_id", experimentId)
            put("run_id", runId)
            put("configuration", item.configuration ?: "")
            put("config_id", item.configId ?: "")
            item.seed?.let { put("seed", it) }
            item.params?.let { put("params", it) }
            record?.producedAtCommit?.let { put("commit", it) }
            (record?.endedAt ?: record?.timestamp)?.let { put("ended_at", it) }
            put("values", JsonObject(item.values.mapValues { JsonPrimitive(it.value) }))
        }
        val file = File(root, ExperimentPaths.pinnedRunFile(experimentId, runId))
        file.parentFile.mkdirs()
        file.writeText(Json { prettyPrint = true }.encodeToString(JsonObject.serializer(), json) + "\n")
        LocalFileSystem.getInstance().refreshAndFindFileByIoFile(file)
    }

    /** Makes the IDE see what was written (the manifest, the pinned run) and rebuilds the graph. Open for tests, whose virtual file system is not the disk. */
    protected open fun syncRebuild() {
        LocalFileSystem.getInstance().refreshAndFindFileByIoFile(File(root, ".acadus/manifest.yaml"))
        project.service<ProvenanceGraphService>().rebuild()
    }

    private fun insertAtCaret(editor: Editor, text: String): Boolean {
        var ok = false
        val action = Runnable {
            WriteCommandAction.runWriteCommandAction(project, "Insert Acadus value", null, {
                val offset = editor.caretModel.offset
                editor.document.insertString(offset, text)
                editor.caretModel.moveToOffset(offset + text.length)
                FileDocumentManager.getInstance().saveDocument(editor.document)
                ok = true
            })
        }
        val app = ApplicationManager.getApplication()
        if (app.isDispatchThread) action.run() else app.invokeAndWait(action)
        return ok
    }

    /**
     * The fix for a superseded binding. An aggregate value: aggregates the experiment again
     * (`experiment aggregate`, which reads the runs now) and adopts the new file. A pinned run:
     * pins the newest newer run instead and points the artifact at it. Returns what was done.
     */
    fun updateToLatest(artifactId: String, indicator: ProgressIndicator = EmptyProgressIndicator()): String {
        val graph = project.service<ProvenanceGraphService>()
        val decl = graph.artifactDecl(artifactId) ?: throw ExperimentPromotionException("Unknown artifact '$artifactId'.")
        val producer = graph.producerForArtifact(artifactId) ?: throw ExperimentPromotionException("No producer declares '$artifactId'.")
        val origin = ExperimentOrigin.of(decl, root) ?: throw ExperimentPromotionException("'$artifactId' does not read an experiment result.")
        val superseded = ExperimentSupersession.check(root, origin) ?: return "'$artifactId' already holds the latest result."
        when (origin) {
            is ExperimentOrigin.AggregateStat -> {
                val answer = project.service<ExperimentService>().aggregate(origin.experimentId)
                if (!answer.ok) throw ExperimentPromotionException("Aggregating '${origin.experimentId}' failed: ${answer.error}")
                syncRebuild()
            }
            is ExperimentOrigin.PinnedRun -> {
                val newest = superseded.latest
                val item = ExperimentState.items(root, origin.experimentId).firstOrNull { it.runId == newest.runId }
                    ?: throw ExperimentPromotionException("The newest run ${newest.runId} is not in the experiment's state, so its value is not available. Run the experiment again.")
                if (origin.metric !in item.values) throw ExperimentPromotionException("Run ${newest.runId} has no number for '${origin.metric}'.")
                writePinnedRun(origin.experimentId, item, newest.runId!!, decl.format)
                if (!project.service<ManifestWriteService>().repointArtifact(artifactId, ExperimentPaths.pinnedRunFile(origin.experimentId, newest.runId!!))) {
                    throw ExperimentPromotionException("The manifest does not declare '$artifactId' any more.")
                }
                syncRebuild()
            }
        }
        LocalFileSystem.getInstance().refreshAndFindFileByIoFile(File(root, decl.path))
        project.service<PropagationService>().propagateOnly(producer.id, indicator)
        return when (origin) {
            is ExperimentOrigin.AggregateStat -> "Aggregated '${origin.experimentId}' again; '$artifactId' now reads ${superseded.newerRuns.size} more run${if (superseded.newerRuns.size == 1) "" else "s"}."
            is ExperimentOrigin.PinnedRun -> "'$artifactId' now reads run ${superseded.latest.runId}."
        }
    }
}
