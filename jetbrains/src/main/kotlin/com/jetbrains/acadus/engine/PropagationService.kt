package com.jetbrains.acadus.engine

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.WriteAction
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.LocalFileSystem
import com.jetbrains.acadus.adapters.AiRewriteService
import com.jetbrains.acadus.adapters.ExecutionService
import com.jetbrains.acadus.adapters.VcsProvenanceService
import com.jetbrains.acadus.engine.latex.LaTeXCompilationService
import com.jetbrains.acadus.engine.latex.LaTeXValuePropagator
import com.jetbrains.acadus.model.*
import com.jetbrains.acadus.settings.AcadusSettings
import java.time.Instant

@Service(Service.Level.PROJECT)
class PropagationService(private val project: Project) {

    companion object {
        val VALUE_BINDING_PATTERN =
            Regex("""(<!--\s*acadus:value\s+id=([A-Za-z0-9_]+)\s*-->)((?:(?!<!--\s*acadus:value)[\s\S])*?)(<!--\s*/acadus:value\s*-->)""")
    }

    fun regenerateProducer(producerId: String, indicator: ProgressIndicator): PropagationResult {
        val graphService = project.service<ProvenanceGraphService>()
        val producer = graphService.graph().producers.firstOrNull { it.id == producerId }
            ?: return failedResult(producerId, "Unknown producer: $producerId")

        indicator.text = "Running ${producer.script}..."
        val executionService = project.service<ExecutionService>()
        val executed = executionService.runScript(producer, indicator)

        if (executed.exitCode != 0) {
            return PropagationResult(producerId, executed, emptyList(), emptyList())
        }

        refreshOutputFiles(producer)

        val fingerprintService = FingerprintService(project)
        fingerprintService.invalidateCache()

        val updatedArtifacts = mutableListOf<ArtifactUpdate>()
        val proposedRewrites = mutableListOf<ProposedRewrite>()
        val changedValueArtifacts = mutableListOf<Pair<ArtifactDecl, String>>()

        for (artifact in producer.artifacts) {
            val oldHash = graphService.graph().fingerprints[producerId]?.outputsHash?.get(artifact.id)
            val newHash = fingerprintService.outputHash(artifact)
            val changed = oldHash != newHash

            updatedArtifacts.add(ArtifactUpdate(artifact.id, oldHash, newHash, changed))

            if (changed && artifact.kind == ArtifactKind.VALUE) {
                val newValue = fingerprintService.extractFormattedValue(artifact) ?: continue
                changedValueArtifacts.add(artifact to newValue)
            }
        }

        // Propagate values through format-specific paths
        for ((artifact, newValue) in changedValueArtifacts) {
            val bindings = graphService.bindingsForArtifact(artifact.id)
            val (mdBindings, texBindings) = bindings.partition { isMarkdownBinding(it) }

            if (mdBindings.isNotEmpty()) {
                val mdRewrites = propagateMarkdownValue(artifact.id, newValue, mdBindings)
                proposedRewrites.addAll(mdRewrites)
            }

            if (texBindings.isNotEmpty()) {
                // LaTeX values are propagated via the generated values file below
            }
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
            producedDirty = vcsService.isDirty()  // P6
        )
        graphService.updateFingerprint(producerId, fingerprint)

        graphService.rebuild()
        // Refresh the staleness snapshot immediately so allStale() reflects the new fingerprint.
        project.service<StalenessDetector>().recomputeAll()
        project.messageBus.syncPublisher(AcadusEvents.TOPIC).propagationCompleted()

        // T3: delegate LaTeX PDF sync to LaTeXPdfSyncService (NOTIFY/AUTO modes).
        if (hasLaTeXBindings(graphService)) {
            try {
                project.service<com.jetbrains.acadus.engine.latex.LaTeXPdfSyncService>()
                    .onValuesWritten(indicator)
            } catch (_: Exception) {
                // Optional; never fail propagation over PDF sync.
            }
        }

        return PropagationResult(producerId, executed, updatedArtifacts, proposedRewrites)
    }

    /**
     * S6: Propagate values from current on-disk outputs without re-running the script.
     * Used when results were produced externally (cluster, CI) and copied into the project.
     */
    fun propagateOnly(producerId: String, indicator: ProgressIndicator): PropagationResult {
        val graphService = project.service<ProvenanceGraphService>()
        val producer = graphService.graph().producers.firstOrNull { it.id == producerId }
            ?: return failedResult(producerId, "Unknown producer: $producerId")

        indicator.text = "Propagating from current outputs for ${producer.script}..."

        refreshOutputFiles(producer)
        val fingerprintService = FingerprintService(project)
        fingerprintService.invalidateCache()

        val updatedArtifacts = mutableListOf<ArtifactUpdate>()
        val proposedRewrites = mutableListOf<ProposedRewrite>()
        val changedValueArtifacts = mutableListOf<Pair<ArtifactDecl, String>>()

        for (artifact in producer.artifacts) {
            val oldHash = graphService.graph().fingerprints[producerId]?.outputsHash?.get(artifact.id)
            val newHash = fingerprintService.outputHash(artifact)
            val changed = oldHash != newHash
            updatedArtifacts.add(ArtifactUpdate(artifact.id, oldHash, newHash, changed))
            if (changed && artifact.kind == ArtifactKind.VALUE) {
                val newValue = fingerprintService.extractFormattedValue(artifact) ?: continue
                changedValueArtifacts.add(artifact to newValue)
            }
        }

        for ((artifact, newValue) in changedValueArtifacts) {
            val bindings = graphService.bindingsForArtifact(artifact.id)
            val (mdBindings, _) = bindings.partition { isMarkdownBinding(it) }
            if (mdBindings.isNotEmpty()) {
                proposedRewrites.addAll(propagateMarkdownValue(artifact.id, newValue, mdBindings))
            }
        }

        if (hasLaTeXBindings(graphService)) {
            val propagator = com.jetbrains.acadus.engine.latex.LaTeXValuePropagator(project)
            propagator.writeGeneratedValuesFile(graphService.graph().producers) { artifact ->
                fingerprintService.extractFormattedValue(artifact)
            }
        }

        val vcsService = project.service<com.jetbrains.acadus.adapters.VcsProvenanceService>()
        val fingerprint = Fingerprint(
            producerId = producerId,
            inputsHash = fingerprintService.inputsHash(producer),
            outputsHash = updatedArtifacts.associate { it.artifactId to it.newHash },
            producedAtCommit = vcsService.currentCommit(),
            producedAtIso = java.time.Instant.now().toString()
        )
        graphService.updateFingerprint(producerId, fingerprint)
        graphService.rebuild()
        project.service<StalenessDetector>().recomputeAll()
        project.messageBus.syncPublisher(AcadusEvents.TOPIC).propagationCompleted()

        // Re-use the ExecutionResult shape with exitCode=0 and no stdout/stderr.
        return PropagationResult(producerId, ExecutionResult(0, "", "", 0), updatedArtifacts, proposedRewrites)
    }

    fun regenerateAllStale(indicator: ProgressIndicator): List<PropagationResult> {
        val graphService = project.service<ProvenanceGraphService>()
        val detector = project.service<StalenessDetector>()

        val initialStale = detector.allStale()
        val initialStaleProducerIds = initialStale.mapNotNull { status ->
            graphService.producerForArtifact(status.artifactId)?.id
        }.toSet()

        // P1: expand to all downstream producers and sort in DAG order.
        val orderedIds = graphService.topologicalOrder(initialStaleProducerIds)

        val results = mutableListOf<PropagationResult>()
        for (producerId in orderedIds) {
            // N2: Use live statusFor (fresh=true) to avoid racing the debounced VFS snapshot.
            // A downstream producer whose inputs turned out byte-identical after an upstream
            // run should be skipped rather than re-run with stale data.
            val producer = graphService.graph().producers.firstOrNull { it.id == producerId }
            val isLiveStale = producer?.artifacts?.any {
                detector.statusFor(it.id, fresh = true).reason != com.jetbrains.acadus.model.StaleReason.NONE
            } ?: false
            if (producerId !in initialStaleProducerIds && !isLiveStale) continue

            results.add(regenerateProducer(producerId, indicator))
        }
        return results
    }

    private fun isMarkdownBinding(binding: Binding): Boolean {
        val ext = binding.manuscriptPath.substringAfterLast('.', "").lowercase()
        return ext == "md" || ext == "qmd"
    }

    private fun hasLaTeXBindings(graphService: ProvenanceGraphService): Boolean {
        return graphService.graph().bindings.any { binding ->
            binding.manuscriptPath.substringAfterLast('.', "").lowercase() == "tex"
        }
    }

    private fun propagateMarkdownValue(
        artifactId: String,
        newValue: String,
        bindings: List<Binding>
    ): List<ProposedRewrite> {
        val baseDir = project.guessProjectDir() ?: return emptyList()
        val rewrites = mutableListOf<ProposedRewrite>()

        for (binding in bindings) {
            val file = baseDir.findFileByRelativePath(binding.manuscriptPath) ?: continue
            val document = FileDocumentManager.getInstance().getDocument(file) ?: continue
            val text = document.text

            val match = VALUE_BINDING_PATTERN.findAll(text).firstOrNull { m ->
                m.groupValues[2] == artifactId
            } ?: continue

            val oldValue = match.groupValues[3]
            if (oldValue == newValue) continue

            val preSentence = extractSentence(text, match.range.first, match.range.last + 1)
            val valueReplaceStart = match.groups[3]!!.range.first
            val valueReplaceEnd = match.groups[3]!!.range.last + 1

            ApplicationManager.getApplication().invokeAndWait {
                WriteCommandAction.runWriteCommandAction(project) {
                    document.replaceString(valueReplaceStart, valueReplaceEnd, newValue)
                }
                FileDocumentManager.getInstance().saveDocument(document)
            }

            val aiService = project.service<AiRewriteService>()
            val proposedSentence = aiService.proposeRewrite(preSentence, oldValue, newValue)

            // Re-read the sentence from the updated document so originalSentence
            // reflects what the document currently says (new value, old wording).
            // The diff then shows only wording changes, not the value swap.
            val updatedText = document.text
            val updatedMatch = VALUE_BINDING_PATTERN.findAll(updatedText).firstOrNull { m ->
                m.groupValues[2] == artifactId
            }
            val (currentSentence, sentStart, sentEnd) = if (updatedMatch != null) {
                val (s, e) = extractSentenceRange(updatedText, updatedMatch.range.first, updatedMatch.range.last + 1)
                Triple(updatedText.substring(s, e).trim(), s, e)
            } else {
                Triple(preSentence.replace(oldValue, newValue), -1, -1)
            }

            if (currentSentence != proposedSentence) {
                rewrites.add(
                    ProposedRewrite(
                        binding = binding.copy(renderedText = newValue),
                        originalSentence = currentSentence,
                        proposedSentence = proposedSentence,
                        manuscriptPath = binding.manuscriptPath,
                        sentenceStartOffset = sentStart,
                        sentenceEndOffset = sentEnd
                    )
                )
            }
        }

        return rewrites
    }

    internal fun extractSentenceRange(text: String, anchorStart: Int, anchorEnd: Int): Pair<Int, Int> {
        var sentenceStart = anchorStart
        while (sentenceStart > 0 && text[sentenceStart - 1] != '\n') {
            if (sentenceStart > 1 && text[sentenceStart - 1] in ".!?" && text[sentenceStart] == ' ') {
                break
            }
            sentenceStart--
        }

        var sentenceEnd = anchorEnd
        while (sentenceEnd < text.length && text[sentenceEnd] != '\n') {
            if (text[sentenceEnd] in ".!?") {
                sentenceEnd++
                break
            }
            sentenceEnd++
        }

        val trimStart = text.indexOf(text.substring(sentenceStart, sentenceEnd).trimStart(), sentenceStart)
        val trimEnd = sentenceStart + text.substring(sentenceStart, sentenceEnd).trimEnd().length
        return Pair(trimStart.coerceAtLeast(sentenceStart), trimEnd)
    }

    private fun extractSentence(text: String, anchorStart: Int, anchorEnd: Int): String {
        val (s, e) = extractSentenceRange(text, anchorStart, anchorEnd)
        return text.substring(s, e)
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
