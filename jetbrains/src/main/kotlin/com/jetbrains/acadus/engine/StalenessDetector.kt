package com.jetbrains.acadus.engine

import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.jetbrains.acadus.model.*

/**
 * Central staleness detector (S3).
 *
 * [statusFor] always computes fresh from disk — this is the safe, test-compatible behaviour.
 * [allStale] reads from a volatile snapshot that is refreshed on events (graph rebuild,
 * VFS batch, propagation completion), so the tool window and inspection see consistent state
 * without triggering repeated heavy fingerprint recomputation.
 */
@Service(Service.Level.PROJECT)
class StalenessDetector(private val project: Project) {

    private val fingerprintService by lazy { FingerprintService(project) }

    @Volatile
    private var snapshot: Map<String, StaleStatus> = emptyMap()

    /**
     * Returns the staleness status for a single artifact.
     *
     * [fresh] = false (default): returns the snapshot value when available, falling back to a live
     * compute. Suitable for daemon passes (line markers, inspections) — reads are cheap and
     * consistent with the snapshot the tool window shows.
     * [fresh] = true: always computes live from disk. Use for regeneration loops (N2) and
     * Explain Freshness where the caller needs the ground truth.
     */
    fun statusFor(artifactId: String, fresh: Boolean = false): StaleStatus {
        if (!fresh) {
            snapshot[artifactId]?.let { return it }
        }
        return fingerprintService.inPass { computeStatus(artifactId) }
    }

    /**
     * Always computes live — same contract as [statusFor].
     *
     * The snapshot is written by [recomputeAll] and consumed by the VFS listener and
     * startup activity to push stalenessChanged events; it is NOT used here.  Using the
     * snapshot in allStale() caused test failures because the async ProjectActivity
     * (AcadusStartupActivity) can write the snapshot with stale data at unpredictable
     * times relative to test setup.
     */
    fun allStale(): List<StaleStatus> =
        computeAndSnapshot().filter { it.reason != StaleReason.NONE }

    /** Recomputes the full snapshot. Called by the VFS listener and startup activity. */
    fun recomputeAll() {
        computeAndSnapshot()
    }

    /**
     * The stale artifacts of the last snapshot, without computing anything; empty before the first
     * pass. For callers on the UI thread, which must not hash.
     */
    fun lastKnownStale(): List<StaleStatus> = snapshot.values.filter { it.reason != StaleReason.NONE }

    /**
     * Drops snapshot entries for a producer's artifacts when its fingerprint is updated.
     *
     * Without this, the async startup activity can write a stale snapshot (NEVER_PRODUCED)
     * before a test records a fingerprint, and statusFor would read that stale entry instead
     * of computing live. Invalidating on fingerprint write guarantees a live fallback.
     */
    fun invalidateSnapshotForProducer(producerId: String) {
        val graphService = project.service<ProvenanceGraphService>()
        val producer = graphService.graph().producers.firstOrNull { it.id == producerId } ?: return
        val newSnapshot = snapshot.toMutableMap()
        producer.artifacts.forEach { newSnapshot.remove(it.id) }
        snapshot = newSnapshot
    }

    fun recomputeAfterChange(changedPaths: Set<String>): List<StaleStatus> {
        val graphService = project.service<ProvenanceGraphService>()
        val affectedProducerIds = changedPaths.flatMap { graphService.affectedBy(it) }.toSet()

        val updated = fingerprintService.inPass {
            affectedProducerIds.flatMap { producerId ->
                val producer = graphService.graph().producers.firstOrNull { it.id == producerId }
                producer?.artifacts?.map { computeStatus(it.id) } ?: emptyList()
            }
        }

        val newSnapshot = snapshot.toMutableMap()
        for (s in updated) newSnapshot[s.artifactId] = s
        snapshot = newSnapshot

        return updated
    }

    private fun computeAndSnapshot(): List<StaleStatus> {
        val graphService = project.service<ProvenanceGraphService>()
        val all = fingerprintService.inPass {
            graphService.graph().producers
                .flatMap { it.artifacts }
                .map { computeStatus(it.id) }
        }
        snapshot = all.associateBy { it.artifactId }
        return all
    }

    internal fun computeStatus(artifactId: String): StaleStatus {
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

        // A fingerprint is checked under the rules that recorded it (version 1 until the producer next
        // runs), never compared with a hash of another version, so an upgrade marks nothing stale.
        // A version this build does not know cannot be checked at all.
        if (!fingerprintService.supports(fingerprint.fingerprintVersion)) {
            return StaleStatus(artifactId, StaleReason.FINGERPRINT_VERSION)
        }
        if (!fingerprintService.inputsHashMatches(producer, fingerprint)) {
            return StaleStatus(artifactId, StaleReason.INPUT_CHANGED)
        }

        // S6: OUTPUT_DRIFTED — inputs unchanged but output hash changed (external run / nondeterminism).
        val currentOutputHash = fingerprintService.outputHash(artifact)
        val recordedOutputHash = fingerprint.outputsHash[artifactId]
        if (recordedOutputHash != null && currentOutputHash != recordedOutputHash) {
            return StaleStatus(artifactId, StaleReason.OUTPUT_DRIFTED)
        }

        if (artifact.kind == ArtifactKind.VALUE) {
            val bindings = graphService.bindingsForArtifact(artifactId)
            val currentValue = fingerprintService.extractFormattedValue(artifact)
            if (currentValue != null) {
                for (binding in bindings) {
                    // S5: trim whitespace before comparing to avoid spurious mismatches.
                    if (binding.renderedText != null && binding.renderedText.trim() != currentValue.trim()) {
                        return StaleStatus(artifactId, StaleReason.VALUE_MISMATCH)
                    }
                }
            }
        }

        return StaleStatus(artifactId, StaleReason.NONE)
    }
}
