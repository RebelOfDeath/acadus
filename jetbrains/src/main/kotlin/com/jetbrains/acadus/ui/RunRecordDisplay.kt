package com.jetbrains.acadus.ui

import com.jetbrains.acadus.adapters.exp.ExpRunSummary
import com.jetbrains.acadus.model.RunRecord
import com.jetbrains.acadus.model.RunRecords
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** What the Runs tab shows for a record beyond its state: the target, and what a scheduler says. */
object RunRecordDisplay {

    /** The target's name in a record, or its host kind when it has no name; `local` for the built-in runner. */
    fun targetOf(record: RunRecord): String? {
        val target = record.target ?: return if (record.runner == RunRecords.BUILT_IN) "local" else null
        return (target["name"] as? JsonPrimitive)?.content
            ?: ((target["host"] as? JsonObject)?.get("kind") as? JsonPrimitive)?.content
    }

    /**
     * What a scheduler says about the run (a Slurm state, a pending reason): every top-level key of
     * the record, or of its target's scheduler, that names one, rendered as `key: value` without
     * the plugin knowing the keys in advance.
     */
    fun detailOf(record: RunRecord): String? {
        val json = JsonObject(record.extra + listOfNotNull(record.target?.let { "target" to it }))
        return ExpRunSummary.extraStatus(json)
    }
}
