package com.tradexa.mobile.domain

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

data class CandleBoundary(
    val currentOpenMs: Long,
    val currentCloseMs: Long,
    val nextOpenMs: Long,
    val closeInMs: Long,
    val completedOpenMs: Long,
)

data class CandlePanel(
    val label: String,
    val active: Int?,
    val required: Int?,
    val remaining: Int?,
    val stored: Int?,
    val archived: Int?,
    val epochId: String?,
    val continuity: String?,
    val schedule: CandleBoundary?,
    val expectedCloseMs: Long?,
    val acceptedAtMs: Long?,
    val persistenceAtMs: Long?,
    val collectionLine: String,
    val scheduleLine: String,
)

data class ReminderPlan(
    val timeframe: String,
    val triggerAtMs: Long,
    val closeMs: Long,
    val leadMinutes: Int,
    val cached: Boolean,
)

object CandleClock {
    const val H1_MS = 3_600_000L
    const val H4_MS = 14_400_000L
    val nepal: ZoneId = ZoneId.of("Asia/Kathmandu")
    private val stamp: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")
    private val clockTime: DateTimeFormatter = DateTimeFormatter.ofPattern("hh:mm:ss a", java.util.Locale.US)
    private val clockDate: DateTimeFormatter = DateTimeFormatter.ofPattern("EEEE, MMMM d, yyyy", java.util.Locale.US)

    fun schedule(anchorMs: Long?, durationMs: Long, nowMs: Long): CandleBoundary? {
        if (anchorMs == null || durationMs <= 0) return null
        val phase = Math.floorMod(anchorMs, durationMs)
        val into = Math.floorMod(nowMs - phase, durationMs)
        val currentOpenMs = nowMs - into
        val currentCloseMs = currentOpenMs + durationMs
        return CandleBoundary(
            currentOpenMs = currentOpenMs,
            currentCloseMs = currentCloseMs,
            nextOpenMs = currentCloseMs,
            closeInMs = currentCloseMs - nowMs,
            completedOpenMs = currentOpenMs - durationMs,
        )
    }

    fun remaining(active: Int?, required: Int?): Int? = if (active == null || required == null) null else (required - active).coerceAtLeast(0)

    fun displayLines(active: Int?, stored: Int?, archived: Int?, required: Int?): List<String> = listOf(
        "Active Epoch Progress: ${active ?: "UNAVAILABLE"} / ${required ?: "UNAVAILABLE"}",
        "Total Stored: ${stored ?: "UNAVAILABLE"}",
        "Archived: ${archived ?: "UNAVAILABLE"}",
        "Remaining: ${remaining(active, required) ?: "UNAVAILABLE"}",
    )

    fun freshness(stale: Boolean, refreshedAtMs: Long?): String = when {
        refreshedAtMs == null -> "Not synchronized"
        stale -> "Cached"
        else -> "Current"
    }

    fun panel(label: String, candle: CandleProgress, durationMs: Long, nowMs: Long, collectorRunning: Boolean): CandlePanel {
        val anchor = parseInstant(candle.latestOpenUtc)
        val boundary = schedule(anchor, durationMs, nowMs)
        val acceptedAt = parseInstant(candle.lastAcceptedAtUtc)
        val active = candle.active
        val required = candle.required
        val remaining = remaining(active, required)
        val scheduleLine = if (boundary == null) "SCHEDULE UNAVAILABLE" else "Schedule follows the latest accepted open."
        val collectionLine = when {
            boundary == null || anchor == null -> "SCHEDULE UNAVAILABLE"
            !collectorRunning -> "WAITING FOR COLLECTOR"
            anchor < boundary.completedOpenMs -> "WAITING FOR COLLECTOR"
            else -> "Latest completed candle is in the accepted set. The countdown is the next expected close, not a collected candle."
        }
        return CandlePanel(
            label = label,
            active = active,
            required = required,
            remaining = remaining,
            stored = candle.stored,
            archived = candle.archived,
            epochId = candle.epochId,
            continuity = candle.continuity,
            schedule = boundary,
            expectedCloseMs = boundary?.currentCloseMs,
            acceptedAtMs = acceptedAt,
            persistenceAtMs = null,
            collectionLine = collectionLine,
            scheduleLine = scheduleLine,
        )
    }

    fun reminders(panels: List<CandlePanel>, leadMinutes: Int, enabled: Set<String>, cached: Boolean, nowMs: Long): List<ReminderPlan> {
        val lead = leadMinutes.coerceIn(5, 15) * 60_000L
        return panels.mapNotNull { panel ->
            val close = panel.expectedCloseMs ?: return@mapNotNull null
            if (panel.label !in enabled || panel.schedule == null) return@mapNotNull null
            val trigger = close - lead
            if (trigger <= nowMs) return@mapNotNull null
            ReminderPlan(panel.label, trigger, close, leadMinutes.coerceIn(5, 15), cached)
        }
    }

    fun formatNepal(ms: Long): String = Instant.ofEpochMilli(ms).atZone(nepal).format(stamp) + " NPT"

    fun formatNepalClock(ms: Long): Pair<String, String> {
        val zoned = Instant.ofEpochMilli(ms).atZone(nepal)
        return zoned.format(clockTime) to zoned.format(clockDate)
    }

    fun formatUtc(ms: Long): String = Instant.ofEpochMilli(ms).toString()

    fun formatCountdown(ms: Long): String {
        val total = (ms / 1000).coerceAtLeast(0)
        val hours = total / 3600
        val minutes = (total % 3600) / 60
        val seconds = total % 60
        return "%02d:%02d:%02d".format(hours, minutes, seconds)
    }

    private fun parseInstant(value: String?): Long? = try {
        if (value.isNullOrBlank()) null else Instant.parse(value).toEpochMilli()
    } catch (_: Exception) {
        null
    }
}
