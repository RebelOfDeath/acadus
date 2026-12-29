package io.acadus.engine.slides

import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import io.acadus.engine.ProvenanceGraphService
import io.acadus.engine.StalenessDetector
import io.acadus.engine.tikz.TikzWorkspace
import io.acadus.model.ArtifactKind
import io.acadus.model.StaleReason
import java.nio.file.Path

/** A generated value of the project, for `\acadusvalue{id}`. */
data class SlideValue(
    val id: String,
    val value: String,
    /** Its producer or inputs changed since the last run. */
    val stale: Boolean,
    val description: String? = null,
)

/** Where a slide editor gets the generated values from. Called from background threads. */
fun interface SlideValues {
    /** The values of a deck that is compiled in [rootDir], sorted by id. */
    fun values(rootDir: Path): List<SlideValue>
}

/** The values of the project's manifest, as the generated values file has them. */
class IdeSlideValues(private val project: Project, private val workspace: TikzWorkspace) : SlideValues {
    override fun values(rootDir: Path): List<SlideValue> {
        val written = workspace.values(rootDir).first
        val staleness = project.service<StalenessDetector>()
        val declared = project.service<ProvenanceGraphService>().graph().producers
            .flatMap { producer -> producer.artifacts.filter { it.kind == ArtifactKind.VALUE }.map { it.id to producer } }.toMap()
        return (written.keys + declared.keys).sorted().map { id ->
            val stale = id in declared && staleness.statusFor(id).reason != StaleReason.NONE
            SlideValue(id, written[id] ?: UNKNOWN, stale, declared[id]?.let { "Written by ${it.runSummary}" })
        }
    }

    private companion object {
        /** What a compile shows for a value that no run has written. */
        const val UNKNOWN = "??"
    }
}
