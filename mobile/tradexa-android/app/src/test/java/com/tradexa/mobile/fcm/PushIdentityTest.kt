package com.tradexa.mobile.fcm

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PushIdentityTest {
    private val token = "device-token-abcdefghijklmnopqrstuvwxyz"

    @Test
    fun staysNotConfiguredAndDoesNotAcceptAToken() {
        val result = PushIdentity.register(token, configured = false)
        assertTrue(result is RegistrationResult.NotConfigured)
    }

    @Test
    fun rotatesTheReferenceWithoutReturningTheToken() {
        val first = PushIdentity.register(token, configured = true) as RegistrationResult.Accepted
        val second = PushIdentity.register("$token-rotated", configured = true) as RegistrationResult.Accepted
        assertFalse(first.tokenRef == second.tokenRef)
        assertFalse(first.tokenRef.contains(token))
        assertEquals(first.tokenRef, PushIdentity.tokenRef(token))
    }

    @Test
    fun rejectsAnInvalidPayloadAndAnInvalidRegistration() {
        assertNull(WatchdogMessage.parse(mapOf("kind" to "HEARTBEAT_STALE", "severity" to "WARNING")))
        assertNull(WatchdogMessage.parse(mapOf("kind" to "HEARTBEAT_STALE", "severity" to "LOUD", "body" to "x", "observed" to "x", "explanation" to "x", "nextAction" to "x", "atMs" to "1")))
        assertTrue(PushIdentity.register("short", configured = true) is RegistrationResult.Rejected)
        val parsed = WatchdogMessage.parse(mapOf("kind" to "HEARTBEAT_STALE", "severity" to "WARNING", "title" to "Heartbeat", "body" to "Age 120s", "observed" to "alive", "explanation" to "Three polls missed.", "nextAction" to "Read the health screen.", "atMs" to "10", "timeframe" to ""))
        assertEquals("HEARTBEAT_STALE", parsed?.kind)
        assertEquals(false, parsed?.localCheck)
        assertTrue(WatchdogMessage.localTest().body.contains("NOT_CONFIGURED") || WatchdogMessage.localTest().explanation.contains("NOT_CONFIGURED"))
    }
}
