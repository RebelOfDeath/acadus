package com.jetbrains.acadus.startup

import com.intellij.openapi.components.service
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.openapi.project.Project
import com.intellij.util.Alarm
import com.jetbrains.acadus.adapters.OverleafSyncAdapter
import com.jetbrains.acadus.engine.ProvenanceGraphService
import java.util.concurrent.TimeUnit

/**
 * Periodic background pull, following the [AcadusVfsListener] Alarm pattern. Only ever pulls:
 * conflicting files are left untouched (surfaced next time the user pulls manually), and push
 * stays manual-only so an in-progress Overleaf edit never gets silently overwritten.
 */
class OverleafAutoPullScheduler(private val project: Project, private val intervalMinutes: Int) {

    private val alarm = Alarm(Alarm.ThreadToUse.POOLED_THREAD, project)

    fun start() {
        scheduleNext()
    }

    private fun scheduleNext() {
        if (project.isDisposed) return
        val delayMs = TimeUnit.MINUTES.toMillis(intervalMinutes.toLong()).toInt()
        alarm.addRequest({
            runPull()
            scheduleNext()
        }, delayMs)
    }

    private fun runPull() {
        if (project.isDisposed) return
        val adapter = project.service<OverleafSyncAdapter>()
        if (!adapter.isConfigured()) return
        val result = adapter.pull(EmptyProgressIndicator())
        if (result.success && result.changedFiles.isNotEmpty()) {
            project.service<ProvenanceGraphService>().rebuild()
        }
    }
}
