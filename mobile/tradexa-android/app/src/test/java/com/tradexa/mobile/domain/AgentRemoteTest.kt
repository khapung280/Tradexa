package com.tradexa.mobile.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AgentRemoteTest {
    @Test
    fun pairsOnceAndContinuesWithAOneTimeToken() {
        val calls = mutableListOf<String>()
        val transport = AgentTransport { _, authorization, json ->
            calls += json
            when {
                json.contains("pairingCode") -> AgentCall(200, """{"paired":true,"deviceToken":"${"ab".repeat(32)}"}""")
                json.contains("prepare_continue") -> AgentCall(200, """{"continuationToken":"${"cd".repeat(32)}"}""")
                json.contains(""""action":"continue"""") -> {
                    assertTrue(authorization?.startsWith("Bearer ") == true)
                    AgentCall(200, """{"status":"blocked","report":"cursor_sdk_unavailable"}""")
                }
                else -> AgentCall(401, """{"error":"device_rejected"}""")
            }
        }
        val remote = AgentRemote("http://100.64.0.2:8790/", transport, MemoryAgentVault())
        assertEquals("Paired.", remote.pair("code"))
        assertTrue(remote.continueTask().contains("cursor_sdk_unavailable"))
        assertTrue(calls.any { it.contains("continuationToken") })
        assertTrue(calls.none { it.contains("powershell") })
    }

    @Test
    fun explainsAnUnpairedDeviceAndABadUrl() {
        val remote = AgentRemote("http://8.8.8.8/", AgentTransport { _, _, _ -> AgentCall(500, "{}") }, MemoryAgentVault())
        assertEquals("The controller URL was rejected.", remote.pair("code"))
        val paired = AgentRemote("http://127.0.0.1:8790/", AgentTransport { _, _, _ -> AgentCall(401, """{"error":"device_rejected"}""") }, MemoryAgentVault())
        assertEquals("This device is not paired.", paired.status())
        val limited = AgentRemote("http://127.0.0.1:8790/", AgentTransport { _, _, _ -> AgentCall(403, """{"error":"pairing_limited"}""") }, MemoryAgentVault())
        assertEquals("Too many pairing attempts. Wait and try again.", limited.pair("code"))
    }
}
