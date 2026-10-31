package com.jetbrains.acadus.engine

import com.intellij.util.messages.Topic
import com.jetbrains.acadus.model.StaleStatus

interface AcadusEvents {
    companion object {
        @JvmField
        val TOPIC = Topic.create("Acadus Events", AcadusEvents::class.java)
    }

    fun graphRebuilt() {}
    fun stalenessChanged(staleStatuses: List<StaleStatus>) {}
    fun propagationCompleted() {}
    /** A run was started, changed state, or ended (any runner); the Runs tab reloads. May be called from a background thread. */
    fun runsChanged() {}
    /** An experiment was started, changed, or ended; the Experiments tab reloads. May be called from a background thread. */
    fun experimentsChanged() {}
    fun pdfStateChanged() {}
    fun compilationFailed(log: String) {}
}
