package com.jetbrains.acadus.engine

import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.adapters.ArsAdapter
import com.jetbrains.acadus.model.*

@Service(Service.Level.PROJECT)
class ClaimGroundingService(private val project: Project) {

    fun verifyValues(): List<GroundingProblem> {
        val graphService = project.service<ProvenanceGraphService>()
        val fingerprintService = FingerprintService(project)
        val problems = mutableListOf<GroundingProblem>()

        for (producer in graphService.graph().producers) {
            for (artifact in producer.artifacts) {
                if (artifact.kind != ArtifactKind.VALUE) continue

                val expectedValue = fingerprintService.extractFormattedValue(artifact) ?: continue
                val bindings = graphService.bindingsForArtifact(artifact.id)

                for (binding in bindings) {
                    val actualValue = binding.renderedText ?: continue
                    if (actualValue != expectedValue) {
                        problems.add(GroundingProblem(binding, expectedValue, actualValue))
                    }
                }
            }
        }

        return problems
    }

    fun checkCitations(indicator: ProgressIndicator): CitationReport {
        val arsAdapter = project.service<ArsAdapter>()
        if (!arsAdapter.isConfigured()) {
            return CitationReport(0, emptyList(), raw = "ARS is not configured")
        }
        return arsAdapter.checkCitations("", indicator)
    }
}
