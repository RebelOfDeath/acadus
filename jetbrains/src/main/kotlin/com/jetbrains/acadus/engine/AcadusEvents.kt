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
    fun pdfStateChanged() {}
    fun compilationFailed(log: String) {}
}
