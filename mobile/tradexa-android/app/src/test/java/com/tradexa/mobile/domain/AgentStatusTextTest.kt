package com.tradexa.mobile.domain

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AgentStatusTextTest {
    @Test
    fun showsQueueBlockersAndAnIncompleteSystem() {
        val text = AgentStatusText.from(
            """{"status":"paused","continuousMode":false,"queuePhase":"BLOCKED","completed":1,"chatgpt":"CHATGPT_HANDOFF_NOT_CONFIGURED","blocker":"cursor_sdk_unavailable","cursorSdk":"cursor_sdk_unavailable","systemComplete":false,"privateLink":"PHONE_TAILSCALE_LIVE_TEST_PENDING"}""",
        )
        assertTrue(text.contains("Paused"))
        assertTrue(text.contains("Continuous mode off"))
        assertTrue(text.contains("Queue: BLOCKED"))
        assertTrue(text.contains("Completed tasks: 1"))
        assertTrue(text.contains("CHATGPT_HANDOFF_NOT_CONFIGURED"))
        assertTrue(text.contains("cursor_sdk_unavailable"))
        assertTrue(text.contains("System incomplete"))
        assertTrue(text.contains("PHONE_TAILSCALE_LIVE_TEST_PENDING"))
        assertFalse(text.contains("System complete"))
    }
}
