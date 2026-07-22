package com.jetbrains.acadus.engine

import com.intellij.openapi.application.WriteAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.LocalFileSystem
import com.jetbrains.acadus.adapters.ExecutionService
import com.jetbrains.acadus.adapters.VcsProvenanceService
import com.jetbrains.acadus.engine.latex.LaTeXCompilationService
import com.jetbrains.acadus.engine.latex.LaTeXValuePropagator
import com.jetbrains.acadus.model.*
import com.jetbrains.acadus.settings.AcadusSettings
import java.time.Instant

@Service(Service.Level.PROJECT)
class PropagationService(private val project: Project) {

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

        for (artifact in producer.artifacts) {
            val oldHash = graphService.graph().fingerprints[producerId]?.outputsHash?.get(artifact.id)
            val newHash = fingerprintService.outputHash(artifact)
            val changed = oldHash != newHash
            updatedArtifacts.add(ArtifactUpdate(artifact.id, oldHash, newHash, changed))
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

        for (artifact in producer.artifacts) {
            val oldHash = graphService.graph().fingerprints[producerId]?.outputsHash?.get(artifact.id)
            val newHash = fingerprintService.outputHash(artifact)
            val changed = oldHash != newHash
            updatedArtifacts.add(ArtifactUpdate(artifact.id, oldHash, newHash, changed))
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

    /**
     * Writes the LaTeX generated values file from whatever artifact outputs already exist
     * on disk, without running any producer scripts. Called before LaTeX compilation so a
     * project whose scripts already produced outputs — but where propagation has never
     * run — still gets its \acadusvalue{...} references resolved instead of the whole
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
        val valuesPath = AcadusSettings.getInstance().state.generatedValuesPath
        if (baseDir.findFileByRelativePath(valuesPath) != null) return

        val fingerprintService = FingerprintService(project)
        val propagator = LaTeXValuePropagator(project)
        propagator.writeGeneratedValuesFile(graphService.graph().producers) { artifact ->
            fingerprintService.extractFormattedValue(artifact)
        }
    }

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
