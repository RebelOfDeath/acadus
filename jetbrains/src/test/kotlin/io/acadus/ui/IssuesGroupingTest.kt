package io.acadus.ui

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import io.acadus.model.StaleReason
import io.acadus.model.StaleStatus

class IssuesGroupingTest : BasePlatformTestCase() {

    private val producers = mapOf("acc" to "train", "f1" to "train", "fig_loss" to "train", "fig_pairplot" to "eda")

    /** One edited script made one Issues row per result, all saying "Input changed". */
    fun testStaleResultsOfAProducerFoldIntoOneRow() {
        val stale = listOf("fig_loss", "acc", "f1").map { StaleStatus(it, StaleReason.INPUT_CHANGED) } +
            StaleStatus("fig_pairplot", StaleReason.INPUT_CHANGED)

        val rows = groupStale(stale) { producers[it] }

        assertEquals(2, rows.size)
        val group = rows[0] as StaleRow.Group
        assertEquals("train", group.producerId)
        assertEquals(listOf("fig_loss", "acc", "f1"), group.members.map { it.artifactId })
        assertEquals("train: 3 results stale, input changed", staleGroupText(group))
        assertEquals("fig_pairplot", (rows[1] as StaleRow.One).status.artifactId)
    }

    fun testDifferentReasonsStayApart() {
        val stale = listOf(StaleStatus("acc", StaleReason.INPUT_CHANGED), StaleStatus("f1", StaleReason.OUTPUT_MISSING))
        val rows = groupStale(stale) { producers[it] }
        assertTrue(rows.all { it is StaleRow.One })
    }
}
