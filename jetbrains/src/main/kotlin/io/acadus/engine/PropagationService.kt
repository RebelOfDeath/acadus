package io.acadus.engine

import com.intellij.openapi.application.WriteAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.LocalFileSystem
import io.acadus.adapters.AiRewriteService
import io.acadus.agents.AgentRoleResolver
import io.acadus.settings.AcadusSettings
import io.acadus.settings.AiBackend
import io.acadus.adapters.ExecutionService
import io.acadus.adapters.RunRequest
import io.acadus.adapters.VcsProvenanceService
import io.acadus.engine.latex.LaTeXBindingParser
import io.acadus.engine.latex.LaTeXCompilationService
import io.acadus.engine.latex.LaTeXValuePropagator
import io.acadus.model.*
import io.acadus.settings.AcadusProjectSettings
import java.time.Instant

@Service(Service.Level.PROJECT)
class PropagationService(private val project: Project) {

    /**
     * Runs [producerId] and propagates what it wrote. [target], [params], and [seed] go to acadus-exp
     * when it is the runner; without them the run uses the target last chosen for the producer,
     * its manifest `target:`, or acadus-exp's default.
     */
    fun regenerateProducer(
        producerId: String,
        indicator: ProgressIndicator,
        target: String? = null,
        params: Map<String, String> = emptyMap(),
        seed: Long? = null
    ): PropagationResult {
        val graphService = project.service<ProvenanceGraphService>()
        val producer = graphService.graph().producers.firstOrNull { it.id == producerId }
            ?: return failedResult(producerId, "Unknown producer: $producerId")

        // Snapshot of bindings as rendered *before* this run, so a changed VALUE artifact can be
        // matched against the sentence that quoted its previous value.
        val bindingsBeforeRun = graphService.graph().bindings

        indicator.text = "Running ${producer.runSummary}..."
        val executionService = project.service<ExecutionService>()
        val executed = if (target == null && params.isEmpty() && seed == null) executionService.runScript(producer, indicator)
        else executionService.runProducer(RunRequest(producer, target, params, seed), indicator)

        if (!executed.succeeded) {
            return PropagationResult(producerId, executed, emptyList(), emptyList())
        }

        refreshOutputFiles(producer)

        val fingerprintService = FingerprintService(project)
        fingerprintService.invalidateCache()

        val updatedArtifacts = mutableListOf<ArtifactUpdate>()
        // old->new for VALUE artifacts that actually changed and had a prior rendered value.
        val changedValues = linkedMapOf<String, Pair<String, String>>()
        // current formatted value for every VALUE artifact of this producer, changed or not;
        // lets a rewrite call describe sibling values referenced in the same paragraph.
        val currentValues = mutableMapOf<String, String>()

        for (artifact in producer.artifacts) {
            val oldHash = graphService.graph().fingerprints[producerId]?.outputsHash?.get(artifact.id)
            val newHash = fingerprintService.outputHash(artifact)
            val changed = oldHash != newHash
            updatedArtifacts.add(ArtifactUpdate(artifact.id, oldHash, newHash, changed))

            if (artifact.kind == ArtifactKind.VALUE) {
                val newValue = fingerprintService.extractFormattedValue(artifact)
                if (newValue != null) {
                    currentValues[artifact.id] = newValue
                    if (changed) {
                        val oldRendered = bindingsBeforeRun.firstOrNull { it.artifactId == artifact.id }?.renderedText
                        if (oldRendered != null && oldRendered != newValue) {
                            changedValues[artifact.id] = oldRendered to newValue
                        }
                    }
                }
            }
        }

        val rewriteOutcome = if (changedValues.isEmpty() || !rewritesParagraphs()) {
            RewriteAttemptOutcome(0, 0, emptyList())
        } else {
            rewritesForChangedValues(bindingsBeforeRun, changedValues, currentValues)
        }

        // Write the LaTeX generated values file if any LaTeX bindings exist
        if (hasLaTeXBindings(graphService)) {
            val propagator = LaTeXValuePropagator(project)
            propagator.writeGeneratedValuesFile(graphService.graph().producers) { artifact ->
                fingerprintService.extractFormattedValue(artifact)
            }
        }

        val vcsService = project.service<VcsProvenanceService>()
        val fingerprint = Fingerprint(
            producerId = producerId,
            inputsHash = fingerprintService.inputsHash(producer),
            outputsHash = updatedArtifacts.associate { it.artifactId to it.newHash },
            producedAtCommit = vcsService.currentCommit(),
            producedAtIso = Instant.now().toString(),
            producedDirty = vcsService.isDirty(),  // P6
            fingerprintVersion = FingerprintService.VERSION
        )
        graphService.updateFingerprint(producerId, fingerprint)

        graphService.rebuild()
        // Refresh the staleness snapshot immediately so allStale() reflects the new fingerprint.
        project.service<StalenessDetector>().recomputeAll()
        project.messageBus.syncPublisher(AcadusEvents.TOPIC).propagationCompleted()

        // T3: delegate LaTeX PDF sync to LaTeXPdfSyncService (NOTIFY/AUTO modes).
        if (hasLaTeXBindings(graphService)) {
            try {
                project.service<io.acadus.engine.latex.LaTeXPdfSyncService>()
                    .onValuesWritten(indicator)
            } catch (_: Exception) {
                // Optional; never fail propagation over PDF sync.
            }
        }

        return PropagationResult(producerId, executed, updatedArtifacts, rewriteOutcome.rewrites, rewriteOutcome.attempted,
            rewriteFailures = rewriteOutcome.failed)
    }

    /**
     * Whether the paragraphs of changed values go to the rewrite service. With a model behind it that is one call per
     * paragraph, which the person switches on. Without one, only text that repeats the old number is proposed.
     */
    private fun rewritesParagraphs(): Boolean =
        AcadusSettings.getInstance().state.rewriteOnRegenerate || AgentRoleResolver.rewriteBackend(project) == AiBackend.NONE

    /**
     * S6: Propagate values from current on-disk outputs without re-running the script.
     * Used when results were produced externally (cluster, CI) and copied into the project.
     */
    fun propagateOnly(producerId: String, indicator: ProgressIndicator): PropagationResult {
        val graphService = project.service<ProvenanceGraphService>()
        val producer = graphService.graph().producers.firstOrNull { it.id == producerId }
            ?: return failedResult(producerId, "Unknown producer: $producerId")

        indicator.text = "Propagating from current outputs for ${producer.runSummary}..."

        refreshOutputFiles(producer)
        val fingerprintService = FingerprintService(project)
        fingerprintService.invalidateCache()

        val updatedArtifacts = mutableListOf<ArtifactUpdate>()
        val proposedRewrites = mutableListOf<ProposedRewrite>()

        for (artifact in producer.artifacts) {
            val oldHash = graphService.graph().fingerprints[producerId]?.outputsHash?.get(artifact.id)
            val newHash = fingerprintService.outputHash(artifact)
            val changed = oldHash != newHash
            updatedArtifacts.add(ArtifactUpdate(artifact.id, oldHash, newHash, changed))
        }

        if (hasLaTeXBindings(graphService)) {
            val propagator = io.acadus.engine.latex.LaTeXValuePropagator(project)
            propagator.writeGeneratedValuesFile(graphService.graph().producers) { artifact ->
                fingerprintService.extractFormattedValue(artifact)
            }
        }

        val vcsService = project.service<io.acadus.adapters.VcsProvenanceService>()
        val fingerprint = Fingerprint(
            producerId = producerId,
            inputsHash = fingerprintService.inputsHash(producer),
            outputsHash = updatedArtifacts.associate { it.artifactId to it.newHash },
            producedAtCommit = vcsService.currentCommit(),
            producedAtIso = java.time.Instant.now().toString(),
            producedDirty = vcsService.isDirty(),
            fingerprintVersion = FingerprintService.VERSION
        )
        graphService.updateFingerprint(producerId, fingerprint)
        graphService.rebuild()
        project.service<StalenessDetector>().recomputeAll()
        project.messageBus.syncPublisher(AcadusEvents.TOPIC).propagationCompleted()

        // Re-use the ExecutionResult shape with exitCode=0 and no stdout/stderr.
        return PropagationResult(producerId, ExecutionResult(0, "", "", 0), updatedArtifacts, proposedRewrites)
    }

    fun regenerateAllStale(indicator: ProgressIndicator, target: String? = null): List<PropagationResult> {
        val graphService = project.service<ProvenanceGraphService>()
        val detector = project.service<StalenessDetector>()

        val initialStale = detector.allStale()
        val initialStaleProducerIds = initialStale.mapNotNull { status ->
            graphService.producerForArtifact(status.artifactId)?.id
        }.toSet()

        // P1: expand to all downstream producers and sort in DAG order.
        val orderedIds = graphService.topologicalOrder(initialStaleProducerIds)
        val dag = graphService.producerDag()

        val results = mutableListOf<PropagationResult>()
        // Producer id -> the upstream producer whose failure means it must not run on stale inputs.
        val blockedBy = mutableMapOf<String, String>()
        for (producerId in orderedIds) {
            if (indicator.isCanceled) break

            // N2: Use live statusFor (fresh=true) to avoid racing the debounced VFS snapshot.
            // A downstream producer whose inputs turned out byte-identical after an upstream
            // run should be skipped rather than re-run with stale data.
            val producer = graphService.graph().producers.firstOrNull { it.id == producerId }
            val isLiveStale = producer?.artifacts?.any {
                detector.statusFor(it.id, fresh = true).reason != io.acadus.model.StaleReason.NONE
            } ?: false
            if (producerId !in initialStaleProducerIds && !isLiveStale) continue

            val upstream = blockedBy[producerId]
            if (upstream != null) {
                results.add(notRunResult(producerId, "Not run because upstream producer '$upstream' did not finish."))
                dag[producerId].orEmpty().forEach { blockedBy.putIfAbsent(it, upstream) }
                continue
            }

            val result = regenerateProducer(producerId, indicator, target)
            results.add(result)
            if (result.executed.cancelled) break
            if (!result.executed.succeeded) dag[producerId].orEmpty().forEach { blockedBy.putIfAbsent(it, producerId) }
        }
        return results
    }

    private fun notRunResult(producerId: String, reason: String): PropagationResult =
        PropagationResult(producerId, ExecutionResult(1, "", reason, 0), emptyList(), emptyList(), notRunReason = reason)

    /**
     * Writes the LaTeX generated values file from whatever artifact outputs already exist
     * on disk, without running any producer scripts. Called before LaTeX compilation so a
     * project whose scripts already produced outputs; but where propagation has never
     * run; still gets its \acadusvalue{...} references resolved instead of the whole
     * document falling back to unresolved placeholders.
     *
     * No-ops if there are no LaTeX bindings, the values file already exists, or there's
     * nothing on disk yet to extract values from (writeGeneratedValuesFile itself no-ops
     * when every extractor call returns null).
     */
    fun ensureValuesFileWritten() {
        val graphService = project.service<ProvenanceGraphService>()
        if (!hasLaTeXBindings(graphService)) return

        val baseDir = project.guessProjectDir() ?: return
        val valuesPath = AcadusProjectSettings.getInstance(project).generatedValuesPath()
        if (baseDir.findFileByRelativePath(valuesPath) != null) return

        val fingerprintService = FingerprintService(project)
        val propagator = LaTeXValuePropagator(project)
        propagator.writeGeneratedValuesFile(graphService.graph().producers) { artifact ->
            fingerprintService.extractFormattedValue(artifact)
        }
    }

    /**
     * For each pre-run binding of a changed VALUE artifact, asks AiRewriteService to reword the
     * paragraph around it (the value itself always stays behind the \acadusvalue{} macro; only
     * the surrounding prose commentary can drift). [changedValues] carries old->new per changed
     * artifact id; [currentValues] carries the current value for every VALUE artifact of this
     * producer, changed or not, so a sibling artifact referenced in the same paragraph (e.g. "test
     * accuracy closely matches validation accuracy") can be described to the model instead of
     * silently omitted; a relational claim like that can't be judged from one value alone.
     */
    private fun rewritesForChangedValues(
        bindingsBeforeRun: List<Binding>,
        changedValues: Map<String, Pair<String, String>>,
        currentValues: Map<String, String>
    ): RewriteAttemptOutcome {
        val baseDir = project.guessProjectDir() ?: return RewriteAttemptOutcome(0, 0, emptyList())
        val parser = LaTeXBindingParser(project)
        val rewriteService = project.service<AiRewriteService>()
        // Two changed artifacts can share a paragraph (and thus the same span); propose once.
        val seenSpans = mutableSetOf<Pair<String, Int>>()
        var attempted = 0
        var failed = 0

        val rewrites = changedValues.keys.flatMap { artifactId ->
            val (oldValue, newValue) = changedValues.getValue(artifactId)

            bindingsBeforeRun
                .filter { it.artifactId == artifactId && it.kind == ArtifactKind.VALUE }
                .mapNotNull { binding ->
                    val isLatex = binding.manuscriptPath.substringAfterLast('.', "").lowercase() == "tex"
                    if (!isLatex) return@mapNotNull null // format support is LaTeX-only

                    val file = baseDir.findFileByRelativePath(binding.manuscriptPath) ?: return@mapNotNull null
                    val paragraph = parser.paragraphAround(file, binding) ?: return@mapNotNull null

                    if (!seenSpans.add(binding.manuscriptPath to paragraph.startOffset)) return@mapNotNull null

                    val valueContext = parser.valueMacroIdsIn(paragraph.text)
                        .filter { it != artifactId }
                        .mapNotNull { id ->
                            when {
                                changedValues.containsKey(id) -> {
                                    val (old, new) = changedValues.getValue(id)
                                    "- $id: was $old, now $new"
                                }
                                currentValues.containsKey(id) -> "- $id: ${currentValues.getValue(id)} (unchanged)"
                                else -> null
                            }
                        }
                        .takeIf { it.isNotEmpty() }
                        ?.joinToString("\n")

                    val rewritten = rewriteService.proposeRewrite(
                        paragraph.text, oldValue, newValue, isLaTeX = true, paragraph = null, valueContext = valueContext
                    )
                    when (rewriteService.lastProposal()) {
                        AiRewriteService.ProposalKind.AI_ANSWERED -> attempted++
                        AiRewriteService.ProposalKind.AI_FAILED -> failed++
                        AiRewriteService.ProposalKind.NO_AI -> {}
                    }
                    if (rewritten == paragraph.text) return@mapNotNull null // no wording change for the user to approve

                    ProposedRewrite(
                        binding = binding,
                        originalSentence = paragraph.text,
                        proposedSentence = rewritten,
                        manuscriptPath = binding.manuscriptPath,
                        sentenceStartOffset = paragraph.startOffset,
                        sentenceEndOffset = paragraph.endOffset,
                        oldValue = oldValue,
                        newValue = newValue
                    )
                }
        }
        return RewriteAttemptOutcome(attempted, failed, rewrites)
    }

    /** [attempted]: passages a model answered for; [failed]: passages where the model call failed and the value was substituted. */
    private data class RewriteAttemptOutcome(val attempted: Int, val failed: Int, val rewrites: List<ProposedRewrite>)

    private fun hasLaTeXBindings(graphService: ProvenanceGraphService): Boolean {
        return graphService.graph().bindings.any { binding ->
            binding.manuscriptPath.substringAfterLast('.', "").lowercase() == "tex"
        }
    }

    private fun refreshOutputFiles(producer: Producer) {
        val basePath = project.basePath ?: return
        val fs = LocalFileSystem.getInstance()
        for (artifact in producer.artifacts) {
            val file = fs.refreshAndFindFileByPath("$basePath/${artifact.path}")
            file?.refresh(false, false)
        }
    }

    private fun failedResult(producerId: String, error: String): PropagationResult {
        return PropagationResult(
            producerId,
            ExecutionResult(1, "", error, 0),
            emptyList(),
            emptyList()
        )
    }
}
