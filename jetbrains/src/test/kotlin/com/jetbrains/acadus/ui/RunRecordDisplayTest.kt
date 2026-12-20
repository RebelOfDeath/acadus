package com.jetbrains.acadus.ui

import com.jetbrains.acadus.model.RunRecords
import junit.framework.TestCase

/** What the Runs tab shows next to a record's state: the runner's target and what a scheduler says, found without knowing the keys. */
class RunRecordDisplayTest : TestCase() {

    private fun record(extra: String = "", runner: String = "acadus-exp", target: String = "") = RunRecords.parse(
        """{"schema_version": 2, "run_id": "train-2026-10-31T12-00-00-000", "producer_id": "train", "runner": "$runner",
            "state": "queued", "state_history": [{"state": "queued", "at": "2026-10-31T12:00:00.000Z"}],
            "timestamp": "2026-10-31T12:00:00.000Z" $target $extra}"""
    )

    fun testTheTargetIsTheNameInTheRecord() {
        assertEquals("cluster", RunRecordDisplay.targetOf(record(target = ""","target": {"name": "cluster", "host": {"kind": "ssh", "ssh": "delftblue"}}""")))
    }

    fun testAnUnnamedTargetShowsItsHostKind() {
        assertEquals("ssh", RunRecordDisplay.targetOf(record(target = ""","target": {"host": {"kind": "ssh"}, "scheduler": {"kind": "slurm"}}""")))
    }

    fun testTheBuiltInRunnerRunsLocally() {
        assertEquals("local", RunRecordDisplay.targetOf(record(runner = "built-in")))
        assertNull(RunRecordDisplay.targetOf(record(runner = "acadus-exp")))
    }

    fun testSchedulerKeysAtTheTopLevelAreShownWithoutBeingNamedInAdvance() {
        val r = record(extra = ""","slurm_state": "PENDING", "pending_reason": "Resources", "unrelated": "x" """)
        assertEquals("slurm state: PENDING, pending reason: Resources", RunRecordDisplay.detailOf(r))
    }

    fun testSchedulerKeysInsideTheTargetsSchedulerAreShownToo() {
        val r = record(target = ""","target": {"name": "cluster", "scheduler": {"kind": "slurm", "slurm_state": "RUNNING", "partition": "gpu"}}""")
        assertEquals("slurm state: RUNNING", RunRecordDisplay.detailOf(r))
    }

    fun testNothingToShowIsNull() {
        assertNull(RunRecordDisplay.detailOf(record()))
        assertNull(RunRecordDisplay.detailOf(record(extra = ""","slurm_state": "" """)))
        // Values that are not text are skipped rather than printed as JSON.
        assertNull(RunRecordDisplay.detailOf(record(extra = ""","pending_things": {"a": 1}""")))
    }

    fun testAcadusExpsSchedulerStateAndDetailAreShown() {
        val queued = record(extra = ""","scheduler_state": "PENDING", "scheduler_detail": "Priority" """)
        assertEquals("scheduler state: PENDING, scheduler detail: Priority", RunRecordDisplay.detailOf(queued))
        // A finished run keeps Slurm's final word.
        assertEquals("scheduler state: TIMEOUT", RunRecordDisplay.detailOf(record(extra = ""","scheduler_state": "TIMEOUT" """)))
    }
}
