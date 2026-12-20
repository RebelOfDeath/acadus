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
    /** The project's knowledge base was created or linked; the Overview's "Set up" becomes "Open". May be called from a background thread. */
    fun knowledgeBaseChanged() {}
    fun compilationFailed(log: String) {}
}
