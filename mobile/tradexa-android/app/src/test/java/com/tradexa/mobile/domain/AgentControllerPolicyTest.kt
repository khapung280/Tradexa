package com.tradexa.mobile.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AgentControllerPolicyTest {
    @Test
    fun rejectsShellAndRequiresAOneTimeContinueToken() {
        assertNull(AgentControllerPolicy.command("powershell"))
        assertNull(AgentControllerPolicy.command("continue", "short"))
        val token = "ab".repeat(32)
        assertEquals("continue", AgentControllerPolicy.command("continue", token)?.action)
        assertEquals("Needs a decision", AgentControllerPolicy.statusLabel("blocked"))
        assertEquals("Paused", AgentControllerPolicy.statusLabel("paused"))
    }
}
