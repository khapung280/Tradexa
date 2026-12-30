package com.tradexa.mobile.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CandleClockTest {
    private val h1Anchor = InstantMs.parse("2026-12-03T09:00:00Z")
    private val h4Anchor = InstantMs.parse("2026-12-03T04:00:00Z")
    private val now = InstantMs.parse("2026-12-03T10:30:00Z")

    @Test
    fun convertsNepalTimeAndUtcWithoutUsingLocalMidnight() {
        val midnight = InstantMs.parse("2026-12-03T18:20:05Z")
        assertEquals("2026-12-04 00:05:05 NPT", CandleClock.formatNepal(midnight))
        assertEquals("2026-12-03T18:20:05Z", CandleClock.formatUtc(midnight))
        val clock = CandleClock.formatNepalClock(midnight)
        assertEquals("12:05:05 AM", clock.first)
        assertEquals("Friday, December 4, 2026", clock.second)
    }

    @Test
    fun placesH1AndH4OnTheAcceptedOpenGrid() {
        val h1 = CandleClock.schedule(h1Anchor, CandleClock.H1_MS, now)
        assertEquals(InstantMs.parse("2026-12-03T10:00:00Z"), h1?.currentOpenMs)
        assertEquals(InstantMs.parse("2026-12-03T11:00:00Z"), h1?.currentCloseMs)
        assertEquals("2026-12-03 15:45:00 NPT", CandleClock.formatNepal(h1!!.currentOpenMs))
        assertEquals("2026-12-03 16:45:00 NPT", CandleClock.formatNepal(h1.currentCloseMs))
        val h4 = CandleClock.schedule(h4Anchor, CandleClock.H4_MS, now)
        assertEquals(InstantMs.parse("2026-12-03T08:00:00Z"), h4?.currentOpenMs)
        assertEquals(InstantMs.parse("2026-12-03T12:00:00Z"), h4?.currentCloseMs)
        assertEquals("2026-12-03 13:45:00 NPT", CandleClock.formatNepal(h4!!.currentOpenMs))
        assertEquals("2026-12-03 17:45:00 NPT", CandleClock.formatNepal(h4.currentCloseMs))
        assertEquals("01:30:00", CandleClock.formatCountdown(h4.closeInMs))
    }

    @Test
    fun separatesActiveStoredAndArchivedCounts() {
        val lines = CandleClock.displayLines(active = 21, stored = 81, archived = 60, required = 200)
        assertEquals("Active Epoch Progress: 21 / 200", lines[0])
        assertEquals("Total Stored: 81", lines[1])
        assertEquals("Archived: 60", lines[2])
        assertEquals("Remaining: 179", lines[3])
        assertEquals(179, CandleClock.remaining(21, 200))
        val fourHour = CandleClock.displayLines(active = 6, stored = 21, archived = 15, required = 200)
        assertEquals("Active Epoch Progress: 6 / 200", fourHour[0])
        assertEquals(194, CandleClock.remaining(6, 200))
        assertEquals(81, 21 + 60)
        assertEquals(21, 6 + 15)
    }

    @Test
    fun leavesMissingCountsUnavailableAndMarksCachedData() {
        val missing = CandleClock.displayLines(null, null, null, null)
        assertTrue(missing.all { it.contains("UNAVAILABLE") })
        assertEquals("Not synchronized", CandleClock.freshness(false, null))
        assertEquals("Cached", CandleClock.freshness(true, 1L))
        assertEquals("Current", CandleClock.freshness(false, 1L))
        val changedEpoch = CandleClock.panel("H1", progress(stored = 81, archived = 60, active = 21, epoch = "e-1796281200000"), CandleClock.H1_MS, now, true)
        val previous = CandleClock.panel("H1", progress(stored = 60, archived = 60, active = 0, epoch = "e-old"), CandleClock.H1_MS, now, true)
        assertEquals("e-1796281200000", changedEpoch.epochId)
        assertEquals(21, changedEpoch.active)
        assertEquals(0, previous.active)
    }

    @Test
    fun keepsArchivedCandlesOutOfTheActiveRemainingCount() {
        val panel = CandleClock.panel("H1", progress(stored = 52, archived = 40, active = 12, epoch = "e-new"), CandleClock.H1_MS, now, true)
        assertEquals(12, panel.active)
        assertEquals(188, panel.remaining)
        assertEquals(40, panel.archived)
        assertEquals(52, panel.stored)
        assertEquals("e-new", panel.epochId)
    }

    @Test
    fun reportsAGapAndAMissingScheduleWithoutInventingACandle() {
        val gap = CandleClock.panel("H1", progress(continuity = "gap"), CandleClock.H1_MS, now, true)
        assertEquals("gap", gap.continuity)
        val missing = CandleClock.panel("H4", progress(open = null), CandleClock.H4_MS, now, true)
        assertNull(missing.schedule)
        assertEquals("SCHEDULE UNAVAILABLE", missing.scheduleLine)
        assertEquals("SCHEDULE UNAVAILABLE", missing.collectionLine)
    }

    @Test
    fun showsWaitingWhenTheClosedCandleIsNotTheAcceptedOpen() {
        val waiting = CandleClock.panel("H1", progress(open = "2026-12-03T09:00:00Z"), CandleClock.H1_MS, InstantMs.parse("2026-12-03T11:00:30Z"), true)
        assertEquals("WAITING FOR COLLECTOR", waiting.collectionLine)
        val stopped = CandleClock.panel("H1", progress(open = "2026-12-03T10:00:00Z"), CandleClock.H1_MS, now, false)
        assertEquals("WAITING FOR COLLECTOR", stopped.collectionLine)
    }

    @Test
    fun plansALeadReminderAndSkipsACloseThatAlreadyPassed() {
        val panel = CandleClock.panel("H1", progress(open = "2026-12-03T09:00:00Z"), CandleClock.H1_MS, now, true)
        val plans = CandleClock.reminders(listOf(panel), 5, setOf("H1"), cached = true, nowMs = now)
        assertEquals(1, plans.size)
        assertEquals(panel.expectedCloseMs!! - 5 * 60_000, plans[0].triggerAtMs)
        assertTrue(plans[0].cached)
        val late = CandleClock.reminders(listOf(panel), 5, setOf("H1"), cached = false, nowMs = panel.expectedCloseMs!!)
        assertTrue(late.isEmpty())
    }

    private fun progress(
        stored: Int? = 1,
        archived: Int? = 0,
        active: Int? = 1,
        open: String? = "2026-12-03T09:00:00Z",
        continuity: String? = "contiguous",
        epoch: String? = "e-active",
    ) = CandleProgress(stored, archived, active, 200, epoch, open, "2026-12-03T10:00:00Z", continuity)
}

private object InstantMs {
    fun parse(value: String): Long = java.time.Instant.parse(value).toEpochMilli()
}
