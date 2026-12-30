package com.tradexa.mobile.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AlertPolicyTest {
    @Test
    fun suppressesDuplicateStopsAndSeparatesAStaleHeartbeat() {
        val stopped = repeat(observe(collector = "stopped", broker = "stopped", connection = null, heartbeat = null, health = "DISCONNECTED"), 3)
        assertEquals(listOf("COLLECTOR_DISCONNECTED"), stopped.second.map { it.kind })
        val stale = repeat(observe(heartbeat = 120_000, health = "STALE_HEARTBEAT"), 2)
        assertEquals(listOf("HEARTBEAT_STALE"), stale.second.map { it.kind })
    }

    @Test
    fun doesNotTreatAnOrphanedAdapterAsANormalStop() {
        val orphan = repeat(observe(collector = "stopped", broker = "alive", connection = null, heartbeat = null, health = "DISCONNECTED"), 2)
        assertEquals(listOf("OWNERSHIP_UNCERTAIN"), orphan.second.map { it.kind })
    }

    @Test
    fun emitsRecoveryOnce() {
        val failed = repeat(observe(collector = "stopped", broker = "stopped", connection = null, heartbeat = null, health = "DISCONNECTED"), 2)
        val recovered = AlertPolicy.evaluate(failed.first, observe())
        assertEquals(listOf("COLLECTOR_RECOVERY_SUCCEEDED", "COLLECTION_RESUMED"), recovered.second.map { it.kind })
        assertTrue(AlertPolicy.evaluate(recovered.first, observe()).second.isEmpty())
    }

    @Test
    fun roundTripsMemoryWithoutRepeatingAKnownSignal() {
        val first = AlertPolicy.evaluate(AlertMemory(), observe(signal = "BUY_CANDIDATE"))
        val restored = AlertPolicy.decode(AlertPolicy.encode(first.first))
        val second = AlertPolicy.evaluate(restored, observe(signal = "BUY_CANDIDATE"))
        assertFalse(second.second.any { it.kind == "SIGNAL_AVAILABLE" })
    }

    private fun repeat(observation: AlertObservation, times: Int): Pair<AlertMemory, List<AlertEvent>> {
        var memory = AlertMemory()
        val events = mutableListOf<AlertEvent>()
        repeat(times) {
            val step = AlertPolicy.evaluate(memory, observation)
            memory = step.first
            events += step.second
        }
        return memory to events
    }

    private fun observe(
        collector: String = "alive",
        broker: String = "alive",
        connection: String? = "connected",
        heartbeat: Long? = 1_000,
        health: String = "COLLECTING",
        signal: String = "NO_VALID_SIGNAL",
    ) = AlertObservation(1, collector, broker, connection, heartbeat, health, true, "ready", "contiguous", "contiguous", "COLLECTOR_RUNNING", signal, "open")
}
