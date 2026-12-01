package com.tradexa.jforexdemo;

import org.junit.Test;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Calendar;
import java.util.TimeZone;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class HistoricalChunkPlannerTest {
    @Test
    public void plansANormalWeekdaySixHourChunk() {
        HistoricalChunkPlanner.Plan plan = HistoricalChunkPlanner.plan(utc(2026, 11, 16, 6, 41), utc(2026, 11, 16, 12, 40));
        assertEquals(1, plan.requests.size());
        assertEquals(0, plan.closures.size());
        assertEquals(360, plan.requests.get(0).minutes());
        assertEquals(utc(2026, 11, 16, 6, 41), plan.requests.get(0).fromInclusive);
        assertEquals(utc(2026, 11, 16, 12, 40), plan.requests.get(0).toInclusive);
    }

    @Test
    public void keepsFridayBeforeTheCloseInOneOpenRequest() {
        HistoricalChunkPlanner.Plan plan = HistoricalChunkPlanner.plan(utc(2026, 11, 20, 12, 41), utc(2026, 11, 20, 18, 40));
        assertEquals(1, plan.requests.size());
        assertEquals(0, plan.closures.size());
        assertFalse(containsClosedMinute(plan.requests.get(0)));
    }

    @Test
    public void endsTheFridaySessionAt2159() {
        HistoricalChunkPlanner.Plan plan = HistoricalChunkPlanner.plan(utc(2026, 11, 20, 21, 0), utc(2026, 11, 20, 21, 59));
        assertEquals(1, plan.requests.size());
        assertEquals(utc(2026, 11, 20, 21, 59), plan.requests.get(0).toInclusive);
        assertTrue(HistoricalChunkPlanner.isClosedMinute(utc(2026, 11, 20, 22, 0)));
        assertFalse(HistoricalChunkPlanner.isClosedMinute(utc(2026, 11, 20, 21, 59)));
    }

    @Test
    public void doesNotRequestSaturday() {
        HistoricalChunkPlanner.Plan plan = HistoricalChunkPlanner.plan(utc(2026, 11, 21, 0, 0), utc(2026, 11, 21, 23, 59));
        assertEquals(0, plan.requests.size());
        assertEquals(1, plan.closures.size());
        assertEquals(utc(2026, 11, 21, 0, 0), plan.closures.get(0).fromInclusive);
        assertEquals(utc(2026, 11, 21, 23, 59), plan.closures.get(0).toInclusive);
    }

    @Test
    public void reopensAtSunday2200() {
        assertTrue(HistoricalChunkPlanner.isClosedMinute(utc(2026, 11, 22, 21, 59)));
        assertFalse(HistoricalChunkPlanner.isClosedMinute(utc(2026, 11, 22, 22, 0)));
        HistoricalChunkPlanner.Plan plan = HistoricalChunkPlanner.plan(utc(2026, 11, 22, 21, 0), utc(2026, 11, 22, 22, 5));
        assertEquals(1, plan.requests.size());
        assertEquals(utc(2026, 11, 22, 22, 0), plan.requests.get(0).fromInclusive);
        assertEquals(utc(2026, 11, 22, 22, 5), plan.requests.get(0).toInclusive);
    }

    @Test
    public void plansANormalMondayChunk() {
        HistoricalChunkPlanner.Plan plan = HistoricalChunkPlanner.plan(utc(2026, 11, 23, 0, 41), utc(2026, 11, 23, 6, 40));
        assertEquals(1, plan.requests.size());
        assertEquals(360, plan.requests.get(0).minutes());
        assertEquals(0, plan.closures.size());
    }

    @Test
    public void splitsARequestThatCrossesFridayClose() {
        HistoricalChunkPlanner.Plan plan = HistoricalChunkPlanner.plan(utc(2026, 11, 20, 18, 41), utc(2026, 11, 21, 0, 40));
        assertEquals(1, plan.requests.size());
        assertEquals(utc(2026, 11, 20, 18, 41), plan.requests.get(0).fromInclusive);
        assertEquals(utc(2026, 11, 20, 21, 59), plan.requests.get(0).toInclusive);
        assertEquals(1, plan.closures.size());
        assertEquals(utc(2026, 11, 20, 22, 0), plan.closures.get(0).fromInclusive);
        assertFalse(containsClosedMinute(plan.requests.get(0)));
    }

    @Test
    public void splitsARequestThatCrossesSundayReopen() {
        HistoricalChunkPlanner.Plan plan = HistoricalChunkPlanner.plan(utc(2026, 11, 22, 18, 41), utc(2026, 11, 23, 0, 40));
        assertEquals(1, plan.requests.size());
        assertEquals(utc(2026, 11, 22, 22, 0), plan.requests.get(0).fromInclusive);
        assertEquals(utc(2026, 11, 23, 0, 40), plan.requests.get(0).toInclusive);
        assertEquals(utc(2026, 11, 22, 18, 41), plan.closures.get(0).fromInclusive);
        assertEquals(utc(2026, 11, 22, 21, 59), plan.closures.get(0).toInclusive);
        assertFalse(containsClosedMinute(plan.requests.get(0)));
    }

    @Test
    public void fridayEndpointStopsAtTheLastOpenMinute() {
        long fridayLast = utc(2026, 11, 20, 21, 59);
        assertEquals(fridayLast, HistoricalChunkPlanner.latestOpenMinute(fridayLast));
        assertEquals(fridayLast, HistoricalChunkPlanner.latestOpenMinute(utc(2026, 11, 20, 22, 0)));
        assertEquals(fridayLast, HistoricalChunkPlanner.latestOpenMinute(utc(2026, 11, 20, 23, 15)));
        HistoricalChunkPlanner.Plan plan = HistoricalChunkPlanner.plan(utc(2026, 11, 20, 18, 41), fridayLast);
        assertEquals(fridayLast, plan.requests.get(plan.requests.size() - 1).toInclusive);
        assertEquals(0, plan.closures.size());
    }

    @Test
    public void saturdayEndpointUsesFriday2159() {
        long end = HistoricalChunkPlanner.latestOpenMinute(utc(2026, 11, 21, 15, 0));
        assertEquals(utc(2026, 11, 20, 21, 59), end);
        assertFalse(HistoricalChunkPlanner.isClosedMinute(end));
        HistoricalChunkPlanner.Plan plan = HistoricalChunkPlanner.plan(utc(2026, 11, 20, 21, 0), end);
        assertEquals(end, plan.requests.get(0).toInclusive);
        assertTrue(plan.closures.isEmpty());
    }

    @Test
    public void sundayEndpointBeforeReopenUsesFridayAndReopenStaysOpen() {
        assertEquals(utc(2026, 11, 20, 21, 59), HistoricalChunkPlanner.latestOpenMinute(utc(2026, 11, 22, 0, 0)));
        assertEquals(utc(2026, 11, 20, 21, 59), HistoricalChunkPlanner.latestOpenMinute(utc(2026, 11, 22, 21, 59)));
        long reopen = utc(2026, 11, 22, 22, 0);
        assertEquals(reopen, HistoricalChunkPlanner.latestOpenMinute(reopen));
        HistoricalChunkPlanner.Plan plan = HistoricalChunkPlanner.plan(utc(2026, 11, 20, 21, 50), reopen);
        assertEquals(utc(2026, 11, 20, 21, 59), plan.requests.get(0).toInclusive);
        assertEquals(reopen, plan.requests.get(1).fromInclusive);
        assertEquals(reopen, plan.requests.get(1).toInclusive);
        assertEquals(utc(2026, 11, 20, 22, 0), plan.closures.get(0).fromInclusive);
        assertEquals(utc(2026, 11, 22, 21, 59), plan.closures.get(0).toInclusive);
    }

    @Test
    public void keepsThePartialFirstMinute() {
        HistoricalChunkPlanner.Request first = HistoricalChunkPlanner.plan(HistoricalChunkPlanner.PRODUCTION_ENDPOINT_MS, utc(2026, 11, 16, 12, 40)).requests.get(0);
        assertEquals(HistoricalChunkPlanner.PRODUCTION_ENDPOINT_MS, first.fromInclusive);
        assertEquals(utc(2026, 11, 16, 6, 41), first.fromInclusive);
    }

    @Test
    public void shortensTheFinalChunk() {
        HistoricalChunkPlanner.Plan plan = HistoricalChunkPlanner.plan(utc(2026, 11, 24, 6, 41), utc(2026, 11, 24, 8, 38));
        assertEquals(1, plan.requests.size());
        assertEquals(utc(2026, 11, 24, 8, 38), plan.requests.get(0).toInclusive);
        assertTrue(plan.requests.get(0).minutes() < 360);
    }

    @Test
    public void classifiesAnEmptyOpenIntervalAsAFailure() {
        ChunkFetchDiagnostic diagnostic = ChunkFetchDiagnostic.fromBars("m1-test", 3, utc(2026, 11, 16, 6, 41), utc(2026, 11, 16, 6, 43), 15L, 0, new long[0]);
        assertEquals("empty_open_interval", diagnostic.status);
        assertEquals("empty_open_interval", diagnostic.errorClassification);
        assertTrue(diagnostic.failed());
        assertFalse(diagnostic.toJson().contains("closure"));
    }

    @Test
    public void doesNotTurnAClosedIntervalIntoAnEmptyApiResult() {
        HistoricalChunkPlanner.Plan plan = HistoricalChunkPlanner.plan(utc(2026, 11, 20, 18, 41), utc(2026, 11, 22, 22, 0));
        assertTrue(plan.closures.size() > 0);
        for (HistoricalChunkPlanner.Request request : plan.requests) {
            assertFalse(containsClosedMinute(request));
        }
    }

    @Test
    public void classifiesTimeoutApiErrorAndNullSeparately() {
        ChunkFetchDiagnostic timeout = ChunkFetchDiagnostic.timeout("m1-test", 1, 60_000L, 120_000L, 30_000L, 0, "chunk_timeout");
        ChunkFetchDiagnostic api = ChunkFetchDiagnostic.apiError("m1-test", 1, 60_000L, 120_000L, 12L, 0, "JFException");
        ChunkFetchDiagnostic nil = ChunkFetchDiagnostic.fromBars("m1-test", 1, 60_000L, 120_000L, 4L, 0, null);
        assertEquals("chunk_timeout", timeout.status);
        assertEquals("api_error", api.status);
        assertEquals("null_response", nil.status);
        assertEquals(0, timeout.retryCount);
    }

    @Test
    public void classifiesIncompleteDuplicateAndMissingMinutes() {
        long start = utc(2026, 11, 16, 6, 41);
        long end = utc(2026, 11, 16, 6, 43);
        ChunkFetchDiagnostic incomplete = ChunkFetchDiagnostic.fromBars("m1-test", 0, start, end, 5L, 0, new long[] {start, start + 60_000L});
        ChunkFetchDiagnostic duplicate = ChunkFetchDiagnostic.fromBars("m1-test", 0, start, end, 5L, 0, new long[] {start, start, end});
        ChunkFetchDiagnostic missing = ChunkFetchDiagnostic.fromBars("m1-test", 0, start, end, 5L, 0, new long[] {start, end});
        assertEquals("bars", incomplete.status);
        assertEquals("incomplete_coverage", incomplete.errorClassification);
        assertEquals("duplicate_boundary", duplicate.errorClassification);
        assertEquals("missing_weekday_minute", missing.errorClassification);
        assertTrue(incomplete.failed());
    }

    @Test
    public void usesExactUtcBoundariesAndCoversTheRangeOnce() {
        long start = utc(2026, 11, 16, 6, 41);
        long end = utc(2026, 11, 24, 8, 38);
        HistoricalChunkPlanner.Plan plan = HistoricalChunkPlanner.plan(start, end);
        assertEquals(start, plan.requests.get(0).fromInclusive);
        assertEquals(end, plan.requests.get(plan.requests.size() - 1).toInclusive);
        long previousEnd = Long.MIN_VALUE;
        for (HistoricalChunkPlanner.Request request : plan.requests) {
            assertTrue(request.minutes() <= 360);
            assertTrue(request.fromInclusive % 60_000L == 0L);
            assertTrue(request.toInclusive % 60_000L == 0L);
            if (previousEnd != Long.MIN_VALUE) {
                assertTrue(request.fromInclusive > previousEnd);
            }
            previousEnd = request.toInclusive;
            for (long time = request.fromInclusive; time <= request.toInclusive; time += 60_000L) {
                assertFalse(HistoricalChunkPlanner.isClosedMinute(time));
            }
        }
        boolean[] seen = new boolean[(int) ((end - start) / 60_000L) + 1];
        mark(seen, start, plan);
        for (boolean minute : seen) {
            assertTrue(minute);
        }
    }

    @Test
    public void acceptsTheFridayCloseToSundayReopenAndRejectsAWeekdayHole() {
        long fridayClose = utc(2026, 11, 20, 21, 59);
        long sundayOpen = utc(2026, 11, 22, 22, 0);
        assertTrue(HistoricalChunkPlanner.continuesHistoricalMinute(fridayClose, sundayOpen));
        assertTrue(HistoricalChunkPlanner.continuesHistoricalMinute(fridayClose, fridayClose + 60_000L));
        long fridayAfternoon = utc(2026, 11, 20, 12, 0);
        assertFalse(HistoricalChunkPlanner.continuesHistoricalMinute(fridayAfternoon, sundayOpen));
        long wednesday = utc(2026, 11, 18, 10, 0);
        assertFalse(HistoricalChunkPlanner.continuesHistoricalMinute(wednesday, wednesday + 120_000L));
        assertFalse(HistoricalChunkPlanner.continuesHistoricalMinute(utc(2026, 11, 21, 12, 0), sundayOpen));
    }

    @Test
    public void keepsFailureDiagnosticsAfterALaterRecord() throws Exception {
        Path directory = Files.createTempDirectory("tradexa-chunk-diagnostics");
        Path file = directory.resolve("chunk-diagnostics.jsonl");
        ChunkFetchDiagnostic first = ChunkFetchDiagnostic.fromBars("m1-test", 0, utc(2026, 11, 16, 6, 41), utc(2026, 11, 16, 6, 41), 1L, 0, new long[0]);
        ChunkFetchDiagnostic.append(file, first);
        ChunkFetchDiagnostic.append(file, ChunkFetchDiagnostic.timeout("m1-test", 1, utc(2026, 11, 16, 6, 42), utc(2026, 11, 16, 6, 42), 9L, 0, "chunk_timeout"));
        String text = new String(Files.readAllBytes(file), StandardCharsets.UTF_8);
        assertTrue(text.contains("\"chunkIndex\":0"));
        assertTrue(text.contains("\"status\":\"empty_open_interval\""));
        assertTrue(text.contains("\"status\":\"chunk_timeout\""));
        assertEquals("password=[redacted]", ChunkFetchDiagnostic.sanitize("password=secret-value"));
        assertFalse(ChunkFetchDiagnostic.sanitize("account 123456789").contains("123456789"));
        Files.deleteIfExists(file);
        Files.deleteIfExists(directory.resolve("sdk-log.txt"));
        Files.deleteIfExists(directory);
    }

    private static void mark(boolean[] seen, long start, HistoricalChunkPlanner.Plan plan) {
        for (HistoricalChunkPlanner.Request request : plan.requests) {
            for (long time = request.fromInclusive; time <= request.toInclusive; time += 60_000L) {
                int index = (int) ((time - start) / 60_000L);
                assertFalse(seen[index]);
                seen[index] = true;
            }
        }
        for (HistoricalChunkPlanner.Closure closure : plan.closures) {
            for (long time = closure.fromInclusive; time <= closure.toInclusive; time += 60_000L) {
                int index = (int) ((time - start) / 60_000L);
                assertFalse(seen[index]);
                seen[index] = true;
                assertTrue(HistoricalChunkPlanner.isClosedMinute(time));
            }
        }
    }

    private static boolean containsClosedMinute(HistoricalChunkPlanner.Request request) {
        for (long time = request.fromInclusive; time <= request.toInclusive; time += 60_000L) {
            if (HistoricalChunkPlanner.isClosedMinute(time)) {
                return true;
            }
        }
        return false;
    }

    private static long utc(int year, int month, int day, int hour, int minute) {
        Calendar calendar = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
        calendar.set(Calendar.YEAR, year);
        calendar.set(Calendar.MONTH, month - 1);
        calendar.set(Calendar.DAY_OF_MONTH, day);
        calendar.set(Calendar.HOUR_OF_DAY, hour);
        calendar.set(Calendar.MINUTE, minute);
        calendar.set(Calendar.SECOND, 0);
        calendar.set(Calendar.MILLISECOND, 0);
        return calendar.getTimeInMillis();
    }
}
