package com.jetbrains.acadus.adapters.exp

import com.intellij.openapi.components.service
import com.intellij.openapi.project.guessProjectDir
import com.intellij.testFramework.VfsTestUtil
import com.intellij.testFramework.replaceService
import com.jetbrains.acadus.adapters.VcsProvenanceService
import com.jetbrains.acadus.engine.ExperimentPromotion
import com.jetbrains.acadus.engine.ManifestWriteService
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector
import java.io.File

/**
 * A fake acadus-exp plus a project whose files exist twice, as the light fixture needs: the
 * experiment files and the manifest on disk (where acadus-exp and the plugin's file code read and
 * write them) and a copy of `.acadus/` in the in-memory file system (where the graph and the
 * fingerprints read). [mirror] copies the first into the second; [promotion] does it after each
 * write the way the IDE's file watcher would.
 */
abstract class ExperimentProjectTestCase : FakeExpTestCase() {

    protected val graph get() = project.service<ProvenanceGraphService>()
    protected val staleness get() = project.service<StalenessDetector>()

    override fun setUp() {
        super.setUp()
        val onDisk = object : ManifestWriteService(project) {
            override fun manifestFile(): File = File(baseDir, ".acadus/manifest.yaml")
        }
        project.replaceService(ManifestWriteService::class.java, onDisk, testRootDisposable)
        project.replaceService(VcsProvenanceService::class.java, object : VcsProvenanceService(project) {
            override fun currentCommit(): String? = "c0ffee"
            override fun isDirty(): Boolean = false
        }, testRootDisposable)
        File(baseDir, ".acadus/graph.json").delete()
    }

    /** Copies every file under `.acadus/` (except records and logs) into the virtual file system and rebuilds the graph. */
    fun mirror() {
        val root = project.guessProjectDir()!!
        File(baseDir, ".acadus").walkTopDown().filter { it.isFile && !it.path.contains("/jobs/") && it.length() < 1_000_000 }.forEach {
            VfsTestUtil.createFile(root, it.relativeTo(baseDir).path.replace('\\', '/'), it.readText())
        }
        graph.rebuild()
        staleness.recomputeAll()
    }

    protected fun write(path: String, text: String) = File(baseDir, path).also { it.parentFile.mkdirs() }.writeText(text)

    protected fun promotion() = object : ExperimentPromotion(project) {
        override fun syncRebuild() = this@ExperimentProjectTestCase.mirror()
    }

    /** A finished run record of experiment `sweep`, as acadus-exp writes it, with only the fields the plugin reads here. */
    protected fun runRecord(runId: String, params: String, seed: Int, endedAt: String, commit: String? = "c0ffee", state: String = "finished", experiment: String = "sweep") {
        write(".acadus/runs/$runId.json", """{"schema_version": 2, "run_id": "$runId", "producer_id": "train", "runner": "acadus-exp", "state": "$state", "state_history": [],
            "timestamp": "$endedAt", "ended_at": "$endedAt", "exit_code": 0, "params": $params, "seed": $seed, "experiment_id": "$experiment"
            ${if (commit != null) ", \"produced_at_commit\": \"$commit\"" else ""}}""")
    }

    protected val manifestText get() = File(baseDir, ".acadus/manifest.yaml").readText()
}
