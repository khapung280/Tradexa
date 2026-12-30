package com.tradexa.mobile.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class AgentConnectionDiagnosticsTest {
    @Test
    fun distinguishesEachConnectionState() {
        assertEquals("PRIVATE_URL_NOT_CONFIGURED", AgentConnectionDiagnostics.state(false, true, true, true, true, false, true, true))
        assertEquals("PC_TAILSCALE_OFFLINE", AgentConnectionDiagnostics.state(true, false, true, true, true, false, true, true))
        assertEquals("PHONE_TAILSCALE_OFFLINE", AgentConnectionDiagnostics.state(true, true, false, true, true, false, true, true))
        assertEquals("CONTROLLER_NOT_RUNNING", AgentConnectionDiagnostics.state(true, true, null, false, true, false, true, false))
        assertEquals("DEVICE_REVOKED", AgentConnectionDiagnostics.state(true, true, true, true, true, true, true, true))
        assertEquals("PAIRING_REQUIRED", AgentConnectionDiagnostics.state(true, true, true, true, false, false, true, true))
        assertEquals("AUTHENTICATION_REQUIRED", AgentConnectionDiagnostics.state(true, true, true, true, true, false, false, true))
        assertEquals("PHONE_TAILSCALE_LIVE_TEST_PENDING", AgentConnectionDiagnostics.state(true, true, null, true, true, false, true, false))
        assertEquals("CONNECTED", AgentConnectionDiagnostics.state(true, true, true, true, true, false, true, true))
    }

    @Test
    fun doesNotTreatThePcAsThePhone() {
        val pcOnly = AgentConnectionDiagnostics.state(true, true, null, true, true, false, true, false)
        assertEquals("PHONE_TAILSCALE_LIVE_TEST_PENDING", pcOnly)
        assertNotEquals("PHONE_TAILSCALE_OFFLINE", pcOnly)
        assertNotEquals("CONNECTED", pcOnly)
    }
}
