package com.jetbrains.acadus.mcp

import com.intellij.mcpserver.McpExpectedError
import com.intellij.testFramework.fixtures.BasePlatformTestCase

/**
 * The brave mode switch is read by name, since its declaration differs between IDE versions
 * (and is Kotlin-internal in some), so the test sets it by name too.
 */
class McpBraveModeTest : BasePlatformTestCase() {

    private fun state(): Any {
        val settings = Class.forName("com.intellij.mcpserver.settings.McpServerSettings", true, McpExpectedError::class.java.classLoader)
            .getMethod("getInstance").invoke(null)
        return settings.javaClass.getMethod("getState").invoke(settings)
    }

    private fun setBraveMode(on: Boolean) {
        val state = state()
        state.javaClass.getMethod("setEnableBraveMode", Boolean::class.javaPrimitiveType).invoke(state, on)
    }

    fun testReadsTheMcpServerBraveModeSetting() {
        val state = state()
        val before = state.javaClass.getMethod("getEnableBraveMode").invoke(state) as Boolean
        try {
            setBraveMode(false)
            assertFalse(McpBraveMode.isOn())
            setBraveMode(true)
            assertTrue(McpBraveMode.isOn())
        } finally {
            setBraveMode(before)
        }
    }
}
