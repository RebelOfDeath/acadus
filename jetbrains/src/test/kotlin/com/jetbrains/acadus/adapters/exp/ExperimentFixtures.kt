package com.jetbrains.acadus.adapters.exp

/** Scenario files for the fake acadus-exp's `experiment` commands (see the header of the script). */
object ExperimentFixtures {

    const val IDEA = "idea-trust-calibration-probe-k3x5q2"
    val TESTS = """[{"idea": "$IDEA", "version": 2}]"""

    private fun counts(planned: Int, pending: Int = 0, queued: Int = 0, running: Int = 0, finished: Int = 0, failed: Int = 0, cancelled: Int = 0, lost: Int = 0) =
        """{"planned": $planned, "pending": $pending, "queued": $queued, "running": $running, "finished": $finished, "failed": $failed, "cancelled": $cancelled, "lost": $lost}"""

    private fun run(index: Int, cfg: String, params: String, seed: Int, runId: String?, state: String, extra: String = "") =
        """{"index": $index, "configuration": "$cfg", "params": $params, "seed": $seed, ${if (runId != null) "\"run_id\": \"$runId\"," else ""} "state": "$state", "reused": false$extra}"""

    private const val C1 = "depth=2,lr=0.1"
    private const val C2 = "depth=4,lr=0.1"
    private const val P1 = """{"depth": 2, "lr": 0.1}"""
    private const val P2 = """{"depth": 4, "lr": 0.1}"""

    /** Two configurations, two seeds each, all finished. */
    val completeRuns = listOf(
        run(0, C1, P1, 0, "train-a0", "finished"), run(1, C1, P1, 1, "train-a1", "finished"),
        run(2, C2, P2, 0, "train-b0", "finished"), run(3, C2, P2, 1, "train-b1", "finished")
    )

    private fun status(state: String, counts: String, runs: List<String>, driverAlive: Boolean = false, stopped: String? = null, extra: String = "") =
        """{"state": "$state", "driver": {"alive": $driverAlive, "pid": ${if (driverAlive) 4242 else "null"}}, "stopped": ${stopped?.let { "\"$it\"" } ?: "null"}, "target": "local",
            "commit": "c0ffee", "concurrency": 1, "budget": {"max_runs": 10, "max_hours": 2.5}, "tests": $TESTS, "started_at": "2026-10-31T12:00:00.000Z",
            "ended_at": ${if (driverAlive) "null" else "\"2026-10-31T12:05:00.000Z\""}, "counts": $counts, "runs": [${runs.joinToString(",")}] $extra}"""

    val completeStatus = status("complete", counts(4, finished = 4), completeRuns)

    val compare = """{"metrics": ["acc"], "configurations": [
        {"index": 0, "id": "depth_2_lr_0_1", "key": "$C1", "params": $P1, "runs": ${counts(2, finished = 2)}, "run_ids": ["train-a0", "train-a1"],
         "metrics": {"acc": {"n": 2, "mean": 0.615, "std": 0.0070710678, "min": 0.61, "max": 0.62, "run_ids": ["train-a0", "train-a1"]}}},
        {"index": 1, "id": "depth_4_lr_0_1", "key": "$C2", "params": $P2, "runs": ${counts(2, finished = 1, failed = 1)}, "run_ids": ["train-b0"],
         "metrics": {"acc": {"n": 1, "mean": 0.715, "std": null, "min": 0.715, "max": 0.715, "run_ids": ["train-b0"]}}}]}"""

    /** A comparison where nothing finished: every configuration has no metric values. */
    val compareNothingFinished = """{"metrics": ["acc"], "configurations": [
        {"index": 0, "id": "depth_2_lr_0_1", "key": "$C1", "params": $P1, "runs": ${counts(2, failed = 2)}, "run_ids": [], "metrics": {"acc": {"n": 0, "mean": null, "std": null, "min": null, "max": null, "run_ids": []}}}]}"""

    /** `aggregate.json` of [runs] for the first configuration; the second is the same as in [compare]. */
    fun aggregateFile(runIds: List<String>, mean: Double, commit: String = "c0ffee") = """{"format": "acadus-aggregate/1", "experiment_id": "sweep", "producer": "train",
        "commit": "$commit", "target": "local", "tests": $TESTS, "seeds": [0, 1], "metrics": ["acc"], "configurations": [
        {"id": "depth_2_lr_0_1", "key": "$C1", "params": $P1, "runs": ${counts(runIds.size, finished = runIds.size)}, "run_ids": [${runIds.joinToString(",") { "\"$it\"" }}],
         "metrics": {"acc": {"n": ${runIds.size}, "mean": $mean, "std": 0.01, "min": 0.6, "max": 0.63, "run_ids": [${runIds.joinToString(",") { "\"$it\"" }}]}}},
        {"id": "depth_4_lr_0_1", "key": "$C2", "params": $P2, "runs": ${counts(1, finished = 1)}, "run_ids": ["train-b0"],
         "metrics": {"acc": {"n": 1, "mean": 0.715, "std": null, "min": 0.715, "max": 0.715, "run_ids": ["train-b0"]}}}],
        "by_id": {"depth_2_lr_0_1": {"acc": {"n": ${runIds.size}, "mean": $mean, "std": 0.01, "min": 0.6, "max": 0.63}},
                  "depth_4_lr_0_1": {"acc": {"n": 1, "mean": 0.715, "std": null, "min": 0.715, "max": 0.715}}}}"""

    /** Finished, two configurations, with a comparison and an aggregate to write. */
    fun complete(id: String = "sweep") = """{"producer": "train", "tests": $TESTS, "statuses": [$completeStatus], "compare": $compare,
        "aggregate_file": ${aggregateFile(listOf("train-a0", "train-a1"), 0.615)}}"""

    /** Running for two polls (one run in progress, one pending), then complete. */
    fun running() = """{"producer": "train", "tests": $TESTS, "statuses": [
        ${status("running", counts(4, pending = 2, running = 1, finished = 1), listOf(run(0, C1, P1, 0, "train-a0", "finished"), run(1, C1, P1, 1, "train-a1", "running"), run(2, C2, P2, 0, null, "pending"), run(3, C2, P2, 1, null, "pending")), driverAlive = true)},
        ${status("running", counts(4, pending = 1, running = 1, finished = 2), completeRuns.take(2) + listOf(run(2, C2, P2, 0, "train-b0", "running"), run(3, C2, P2, 1, null, "pending")), driverAlive = true)},
        $completeStatus], "compare": $compare}"""

    /** Ended with one failed and one cancelled run. */
    fun incompleteWithFailures() = """{"producer": "train", "tests": $TESTS, "statuses": [${status(
        "incomplete", counts(4, finished = 2, failed = 1, cancelled = 1),
        listOf(run(0, C1, P1, 0, "train-a0", "finished"), run(1, C1, P1, 1, "train-a1", "finished"),
            run(2, C2, P2, 0, "train-b0", "failed"), run(3, C2, P2, 1, null, "cancelled", ", \"error\": \"cancelled before it started\"")), stopped = "cancelled")}], "compare": $compare}"""

    /** Slurm: queued tasks of a job array, one pending with a reason. */
    fun slurm() = """{"producer": "train", "tests": $TESTS, "statuses": [${status(
        "running", counts(2, queued = 1, running = 1),
        listOf(run(0, C1, P1, 0, "train-a0", "running", ", \"job_id\": \"4711_0\", \"scheduler_state\": \"RUNNING\""),
            run(1, C1, P1, 1, "train-a1", "queued", ", \"job_id\": \"4711_1\", \"scheduler_state\": \"PENDING\", \"scheduler_detail\": \"Priority\"")), driverAlive = true)}]}"""

    /** The driver died: the state says so, nothing is alive. */
    fun driverLost() = """{"producer": "train", "tests": $TESTS, "statuses": [${status(
        "incomplete", counts(4, finished = 1, running = 1, pending = 2), listOf(run(0, C1, P1, 0, "train-a0", "finished"), run(1, C1, P1, 1, "train-a1", "running")), stopped = "driver-lost")}]}"""

    /** A file with problems: it lists but does not run. */
    fun invalid() = """{"valid": false, "problems": [{"severity": "error", "message": "'params.grid.depth[1]': parameter 'depth': 'x' is not a valid int", "field": "params.grid.depth[1]"}], "statuses": []}"""
}
