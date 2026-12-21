package io.acadus.ui

import com.intellij.testFramework.fixtures.BasePlatformTestCase

class AcadusNotificationsTest : BasePlatformTestCase() {

    fun testSummaryWhenTheModelFoundNothingToChange() {
        assertEquals(
            "Regenerated 1 producer, 8 results updated, no wording change needed in 5 passages.",
            AcadusNotifications.runSummary(1, 8, 0, rewriteAttempts = 5)
        )
    }

    /** A failed model call used to read "AI rewrite checked 5 passages, no wording change needed". */
    fun testSummaryWhenTheModelCallFailed() {
        assertEquals(
            "Regenerated 1 producer, 8 results updated, the AI rewrite failed for 5 passages, which keep their wording.",
            AcadusNotifications.runSummary(1, 8, 0, rewriteAttempts = 0, rewriteFailures = 5)
        )
    }

    fun testSummaryCountsApprovedRewrites() {
        assertEquals(
            "Regenerated 1 producer, 8 results updated, 1 of 4 proposed rewrites approved.",
            AcadusNotifications.runSummary(1, 8, 4, rewriteAttempts = 6, approvedCount = 1)
        )
    }

    fun testSummaryWithoutAModelSaysNothingAboutRewrites() {
        assertEquals("Regenerated 2 producers, 26 results updated.", AcadusNotifications.runSummary(2, 26, 0))
    }

    fun testInitializedSummary() {
        assertEquals(
            "Created 13 files and folders. Register a producer next, from a script's context menu or the Overview.",
            AcadusNotifications.initializedSummary(13, 0)
        )
        assertEquals(
            "Created 2 files and folders, and left 1 existing file unchanged.",
            AcadusNotifications.initializedSummary(2, 1)
        )
    }

    /** A regeneration of two producers with acadus-exp missing showed two identical errors. */
    fun testSingleNotificationShowsOneUntilTheFirstExpires() {
        val holder = SingleNotification()
        val shown = mutableListOf<com.intellij.notification.Notification>()
        fun create() = com.intellij.notification.Notification("Acadus", "acadus-exp is not installed", com.intellij.notification.NotificationType.ERROR)

        assertTrue(holder.show(::create) { shown += it })
        assertFalse(holder.show(::create) { shown += it })
        assertEquals(1, shown.size)

        shown.single().expire()
        assertTrue(holder.show(::create) { shown += it })
        assertEquals(2, shown.size)

        holder.expire()
        assertTrue(shown.last().isExpired)
    }
}
