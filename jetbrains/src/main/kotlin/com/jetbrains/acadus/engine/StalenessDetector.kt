package com.jetbrains.acadus.engine

import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.jetbrains.acadus.model.*

@Service(Service.Level.PROJECT)
class StalenessDetector(private val project: Project) {

    private val fingerprintService by lazy { FingerprintService(project) }

    fun statusFor(artifactId: String): StaleStatus {
        val graphService = project.service<ProvenanceGraphService>()
        val producer = graphService.producerForArtifact(artifactId)
            ?: return StaleStatus(artifactId, StaleReason.NEVER_PRODUCED)

        val artifact = producer.artifacts.firstOrNull { it.id == artifactId }
            ?: return StaleStatus(artifactId, StaleReason.NEVER_PRODUCED)

        val fingerprint = graphService.graph().fingerprints[producer.id]
            ?: return StaleStatus(artifactId, StaleReason.NEVER_PRODUCED)

        val baseDir = project.guessProjectDir()
            ?: return StaleStatus(artifactId, StaleReason.OUTPUT_MISSING)

        val outputFile = baseDir.findFileByRelativePath(artifact.path)
        if (outputFile == null || !outputFile.exists()) {
            return StaleStatus(artifactId, StaleReason.OUTPUT_MISSING)
        }

        val currentInputsHash = fingerprintService.inputsHash(producer)
        if (currentInputsHash != fingerprint.inputsHash) {
            return StaleStatus(artifactId, StaleReason.INPUT_CHANGED)
        }

        if (artifact.kind == ArtifactKind.VALUE) {
            val bindings = graphService.bindingsForArtifact(artifactId)
            val currentValue = fingerprintService.extractFormattedValue(artifact)
            if (currentValue != null) {
                for (binding in bindings) {
                    if (binding.renderedText != null && binding.renderedText != currentValue) {
                        return StaleStatus(artifactId, StaleReason.VALUE_MISMATCH)
                    }
                }
            }
        }

        return StaleStatus(artifactId, StaleReason.NONE)
    }

    fun allStale(): List<StaleStatus> {
        val graphService = project.service<ProvenanceGraphService>()
        return graphService.graph().producers
            .flatMap { it.artifacts }
            .map { statusFor(it.id) }
            .filter { it.reason != StaleReason.NONE }
    }

    fun recomputeAfterChange(changedPaths: Set<String>): List<StaleStatus> {
        fingerprintService.invalidateCache()
        val graphService = project.service<ProvenanceGraphService>()
        val affectedProducerIds = changedPaths.flatMap { graphService.dependentsOf(it) }.toSet()

        return affectedProducerIds.flatMap { producerId ->
            val producer = graphService.graph().producers.firstOrNull { it.id == producerId }
            producer?.artifacts?.map { statusFor(it.id) } ?: emptyList()
        }
    }
}
