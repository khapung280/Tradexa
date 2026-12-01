package com.tradexa.jforexdemo;

import com.dukascopy.api.IBar;
import com.dukascopy.api.IContext;
import com.dukascopy.api.IHistory;
import com.dukascopy.api.system.IClient;
import com.dukascopy.api.JFException;
import org.junit.Test;

import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Calendar;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

public class HistoricalM1FetchTest {
    @Test
    public void loadsOpenChunksWithoutPublishingAManifest() throws Exception {
        Path root = Files.createTempDirectory("tradexa-m1-success");
        Path output = root.resolve("segment").resolve("candles.csv");
        Path attempt = root.resolve("attempt-success");
        FakeHistory history = new FakeHistory(Mode.BARS, 0);
        List<IBar> bars = HistoricalM1Fetch.collect(history.proxy(), utc(2026, 11, 16, 6, 43), output, attempt, HistoricalM1Fetch.FetchDeadline.start(5_000L), "m1-success");
        assertEquals(3, bars.size());
        assertEquals(HistoricalM1Fetch.START_MS, bars.get(0).getTime());
        assertTrue(Files.exists(output));
        assertFalse(Files.exists(output.resolveSibling("manifest.json")));
        assertFalse(Files.exists(attempt.resolve("manifest.json")));
        assertFalse(Files.exists(attempt.resolve("candles.partial.csv")));
        assertEquals(1, history.calls.get());
    }

    @Test
    public void boundsABlockedGetBarsCallAndDoesNotPublish() throws Exception {
        Path root = Files.createTempDirectory("tradexa-m1-timeout");
        Path output = root.resolve("segment").resolve("candles.csv");
        Path attempt = root.resolve("attempt-timeout");
        FakeHistory history = new FakeHistory(Mode.BLOCK, 0);
        long started = System.nanoTime();
        try {
            HistoricalM1Fetch.collect(history.proxy(), HistoricalM1Fetch.START_MS, output, attempt, HistoricalM1Fetch.FetchDeadline.start(400L), "m1-timeout");
            fail("chunk_timeout");
        } catch (HistoricalM1Fetch.Fail ex) {
            assertEquals("chunk_timeout", ex.reason);
        }
        long elapsedMs = (System.nanoTime() - started) / 1_000_000L;
        assertTrue(elapsedMs < 5_000L);
        assertEquals(1, history.calls.get());
        String text = new String(Files.readAllBytes(attempt.resolve("chunk-diagnostics.jsonl")), StandardCharsets.UTF_8);
        assertTrue(text.contains("\"errorClassification\":\"pending\""));
        assertTrue(text.contains("\"status\":\"chunk_timeout\""));
        assertFalse(Files.exists(output));
        assertFalse(Files.exists(attempt.resolve("manifest.json")));
        assertFalse(Files.exists(root.resolve("historical-segments").resolve("manifest.json")));
    }

    @Test
    public void classifiesAThrownApiExceptionWithoutAnotherRequest() throws Exception {
        Failure failure = failOnce(Mode.EXCEPTION, HistoricalM1Fetch.START_MS, "m1-api");
        assertEquals("api_error", failure.reason);
        assertEquals(1, failure.history.calls.get());
        assertTrue(failure.diagnostics.contains("\"status\":\"api_error\""));
        assertTrue(failure.diagnostics.contains("\"errorClassification\":\"JFException\""));
        assertFalse(Files.exists(failure.output));
        assertFalse(Files.exists(failure.attempt.resolve("manifest.json")));
    }

    @Test
    public void classifiesANullResponse() throws Exception {
        Failure failure = failOnce(Mode.NULL, HistoricalM1Fetch.START_MS, "m1-null");
        assertEquals("null_response", failure.reason);
        assertTrue(failure.diagnostics.contains("\"status\":\"null_response\""));
        assertFalse(Files.exists(failure.output));
    }

    @Test
    public void classifiesAnEmptyOpenInterval() throws Exception {
        Failure failure = failOnce(Mode.EMPTY, HistoricalM1Fetch.START_MS, "m1-empty");
        assertEquals("empty_open_interval", failure.reason);
        assertTrue(failure.diagnostics.contains("\"status\":\"empty_open_interval\""));
        assertFalse(failure.diagnostics.contains("closure"));
        assertFalse(Files.exists(failure.output));
        assertFalse(Files.exists(failure.attempt.resolve("manifest.json")));
    }

    @Test
    public void rejectsAMissingWeekdayMinuteAndKeepsTheEarlierPartial() throws Exception {
        Path root = Files.createTempDirectory("tradexa-m1-gap");
        Path output = root.resolve("segment").resolve("candles.csv");
        Path attempt = root.resolve("attempt-gap");
        FakeHistory history = new FakeHistory(Mode.GAP, 2);
        try {
            HistoricalM1Fetch.collect(history.proxy(), utc(2026, 11, 16, 18, 40), output, attempt, HistoricalM1Fetch.FetchDeadline.start(10_000L), "m1-gap");
            fail("missing");
        } catch (HistoricalM1Fetch.Fail ex) {
            assertEquals("missing_weekday_minute", ex.reason);
        }
        Path partial = attempt.resolve("candles.partial.csv");
        byte[] first = Files.readAllBytes(partial);
        assertTrue(first.length > 0);
        assertFalse(new String(first, StandardCharsets.UTF_8).contains("manifest"));
        assertFalse(Files.exists(output));
        assertFalse(Files.exists(attempt.resolve("manifest.json")));
        Path second = root.resolve("attempt-gap-2");
        try {
            HistoricalM1Fetch.collect(new FakeHistory(Mode.EMPTY, 0).proxy(), HistoricalM1Fetch.START_MS, output, second, HistoricalM1Fetch.FetchDeadline.start(5_000L), "m1-gap-2");
            fail("empty");
        } catch (HistoricalM1Fetch.Fail ex) {
            assertEquals("empty_open_interval", ex.reason);
        }
        assertTrue(Arrays.equals(first, Files.readAllBytes(partial)));
        assertFalse(Files.exists(second.resolve("candles.partial.csv")));
        assertFalse(Files.exists(output.resolveSibling("manifest.json")));
    }

    @Test
    public void saturdayEndpointStopsAtFriday2159WithoutAClosedRequest() throws Exception {
        long saturday = utc(2026, 11, 21, 12, 0);
        long expected = utc(2026, 11, 20, 21, 59);
        List<IBar> bars = loadWeekend(saturday, "m1-saturday");
        assertEquals(expected, bars.get(bars.size() - 1).getTime());
        assertEquals(HistoricalM1Fetch.START_MS, bars.get(0).getTime());
    }

    @Test
    public void sundayReopenEndpointIncludesTheFirstOpenMinute() throws Exception {
        long sundayOpen = utc(2026, 11, 22, 22, 0);
        List<IBar> bars = loadWeekend(sundayOpen, "m1-sunday");
        assertEquals(sundayOpen, bars.get(bars.size() - 1).getTime());
        assertEquals(utc(2026, 11, 20, 21, 59), bars.get(bars.size() - 2).getTime());
    }

    @Test
    public void anInterruptIgnoringCallDoesNotAllowASecondHistoryRequest() throws Exception {
        Path root = Files.createTempDirectory("tradexa-m1-ignore");
        Path output = root.resolve("segment").resolve("candles.csv");
        Path attempt = root.resolve("attempt-ignore");
        FakeHistory history = new FakeHistory(Mode.IGNORE, 0);
        long started = System.nanoTime();
        try {
            HistoricalM1Fetch.collect(history.proxy(), HistoricalM1Fetch.START_MS, output, attempt, HistoricalM1Fetch.FetchDeadline.start(200L), "m1-ignore");
            fail("chunk_timeout");
        } catch (HistoricalM1Fetch.Fail ex) {
            assertEquals("chunk_timeout", ex.reason);
        }
        assertTrue(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started) < 5_000L);
        assertTrue(history.entered.await(2, TimeUnit.SECONDS));
        assertTrue(history.hold.get());
        assertEquals(1, history.calls.get());
        FakeHistory second = new FakeHistory(Mode.BARS, 0);
        try {
            HistoricalM1Fetch.collect(second.proxy(), HistoricalM1Fetch.START_MS, output, root.resolve("attempt-ignore-2"), HistoricalM1Fetch.FetchDeadline.start(1_000L), "m1-ignore-2");
            fail("still_running");
        } catch (HistoricalM1Fetch.Fail ex) {
            assertEquals("history_call_still_running", ex.reason);
        } finally {
            history.hold.set(false);
            assertTrue(history.finished.await(2, TimeUnit.SECONDS));
            waitForHistoryIdle();
        }
        assertEquals(0, second.calls.get());
        assertFalse(Files.exists(output));
        String text = new String(Files.readAllBytes(attempt.resolve("chunk-diagnostics.jsonl")), StandardCharsets.UTF_8);
        assertTrue(text.contains("\"status\":\"chunk_timeout\""));
        assertFalse(text.contains("\"status\":\"timeout\""));
    }

    @Test
    public void oneDeadlineCoversConnectionAndLaterChunks() throws Exception {
        ManualClock clock = new ManualClock();
        HistoricalM1Fetch.FetchDeadline deadline = HistoricalM1Fetch.FetchDeadline.start(clock, 1_000L);
        assertEquals(1_000L, HistoricalM1Fetch.connectWaitMs(deadline, 30_000L));
        clock.advance(200L);
        assertEquals(800L, HistoricalM1Fetch.connectWaitMs(deadline, 30_000L));
        clock.advance(800L);
        assertEquals(0L, HistoricalM1Fetch.connectWaitMs(deadline, 30_000L));
        ManualClock chunkClock = new ManualClock();
        HistoricalM1Fetch.FetchDeadline shared = HistoricalM1Fetch.FetchDeadline.start(chunkClock, 300L);
        Path root = Files.createTempDirectory("tradexa-m1-budget");
        FakeHistory history = new FakeHistory(Mode.BARS, 0);
        HistoricalM1Fetch.collect(history.proxy(), utc(2026, 11, 16, 6, 41), root.resolve("segment").resolve("candles.csv"), root.resolve("attempt-budget"), shared, "m1-budget");
        assertEquals(1, history.calls.get());
        chunkClock.advance(300L);
        try {
            HistoricalM1Fetch.collect(history.proxy(), utc(2026, 11, 16, 6, 41), root.resolve("segment").resolve("candles.csv"), root.resolve("attempt-budget-2"), shared, "m1-budget-2");
            fail("overall");
        } catch (HistoricalM1Fetch.Fail ex) {
            assertEquals("overall_fetch_timeout", ex.reason);
        }
        assertEquals(1, history.calls.get());
        String budgetText = new String(Files.readAllBytes(root.resolve("attempt-budget-2").resolve("chunk-diagnostics.jsonl")), StandardCharsets.UTF_8);
        assertTrue(budgetText.contains("\"status\":\"overall_fetch_timeout\""));
        assertFalse(budgetText.contains("\"status\":\"timeout\""));
        assertFalse(budgetText.contains("\"status\":\"chunk_timeout\""));
    }

    @Test
    public void initialDataTimeoutDoesNotStartAChunk() throws Exception {
        FakeHistory history = new FakeHistory(Mode.BLOCK_INITIAL, 0);
        try {
            HistoricalM1Fetch.readCompletedMinute(history.proxy(), 150L);
            fail("initial");
        } catch (TimeoutException ex) {
            assertEquals(0, history.calls.get());
            try {
                HistoricalM1Fetch.readCompletedMinute(new FakeHistory(Mode.BARS, 0).proxy(), 1_000L);
                fail("still_running");
            } catch (HistoricalM1Fetch.Fail busy) {
                assertEquals("history_call_still_running", busy.reason);
            }
        } finally {
            history.hold.set(false);
            assertTrue(history.finished.await(2, TimeUnit.SECONDS));
            waitForHistoryIdle();
            assertFalse(HistoricalM1Fetch.historyCallActive());
        }
    }

    @Test
    public void blockedDisconnectReturnsWhileTheClientIgnoresInterruption() throws Exception {
        final AtomicBoolean release = new AtomicBoolean(false);
        final CountDownLatch done = new CountDownLatch(1);
        IClient client = (IClient) Proxy.newProxyInstance(IClient.class.getClassLoader(), new Class<?>[] { IClient.class }, new InvocationHandler() {
            @Override
            public Object invoke(Object proxy, Method method, Object[] args) {
                if ("disconnect".equals(method.getName())) {
                    while (!release.get()) {
                        try {
                            Thread.sleep(20L);
                        } catch (InterruptedException ex) {
                            // Ignore interruption. The deadline must bound the caller anyway.
                        }
                    }
                    done.countDown();
                }
                return null;
            }
        });
        long started = System.nanoTime();
        assertFalse(HistoricalM1Fetch.disconnectWithin(client, HistoricalM1Fetch.FetchDeadline.start(200L)));
        assertTrue(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started) < 2_000L);
        release.set(true);
        assertTrue(done.await(2, TimeUnit.SECONDS));
    }

    @Test
    public void doesNotDisconnectWhileHistoryCallIsActive() throws Exception {
        Path root = Files.createTempDirectory("tradexa-m1-no-disconnect");
        FakeHistory history = new FakeHistory(Mode.IGNORE, 0);
        final AtomicInteger disconnects = new AtomicInteger();
        IClient client = (IClient) Proxy.newProxyInstance(IClient.class.getClassLoader(), new Class<?>[] { IClient.class }, new InvocationHandler() {
            @Override
            public Object invoke(Object proxy, Method method, Object[] args) {
                if ("disconnect".equals(method.getName())) {
                    disconnects.incrementAndGet();
                }
                return null;
            }
        });
        try {
            HistoricalM1Fetch.collect(history.proxy(), HistoricalM1Fetch.START_MS, root.resolve("segment").resolve("candles.csv"), root.resolve("attempt-no-disconnect"), HistoricalM1Fetch.FetchDeadline.start(200L), "m1-no-disconnect");
            fail("chunk_timeout");
        } catch (HistoricalM1Fetch.Fail ex) {
            assertEquals("chunk_timeout", ex.reason);
        }
        assertTrue(HistoricalM1Fetch.historyCallActive());
        long started = System.nanoTime();
        assertFalse(HistoricalM1Fetch.disconnectWithin(client, HistoricalM1Fetch.FetchDeadline.start(5_000L)));
        assertTrue(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started) < 1_000L);
        assertEquals(0, disconnects.get());
        history.hold.set(false);
        assertTrue(history.finished.await(2, TimeUnit.SECONDS));
        waitForHistoryIdle();
    }

    @Test
    public void doesNotStopTheStrategyWhileHistoryCallIsActive() throws Exception {
        Path root = Files.createTempDirectory("tradexa-m1-no-stop");
        FakeHistory history = new FakeHistory(Mode.IGNORE, 0);
        final AtomicInteger stops = new AtomicInteger();
        IContext context = (IContext) Proxy.newProxyInstance(IContext.class.getClassLoader(), new Class<?>[] { IContext.class }, new InvocationHandler() {
            @Override
            public Object invoke(Object proxy, Method method, Object[] args) {
                if ("stop".equals(method.getName())) {
                    stops.incrementAndGet();
                }
                return null;
            }
        });
        try {
            HistoricalM1Fetch.collect(history.proxy(), HistoricalM1Fetch.START_MS, root.resolve("segment").resolve("candles.csv"), root.resolve("attempt-no-stop"), HistoricalM1Fetch.FetchDeadline.start(200L), "m1-no-stop");
            fail("chunk_timeout");
        } catch (HistoricalM1Fetch.Fail ex) {
            assertEquals("chunk_timeout", ex.reason);
        }
        assertTrue(HistoricalM1Fetch.historyCallActive());
        HistoricalM1Fetch.stopStrategyIfIdle(context);
        assertEquals(0, stops.get());
        history.hold.set(false);
        assertTrue(history.finished.await(2, TimeUnit.SECONDS));
        waitForHistoryIdle();
        assertFalse(HistoricalM1Fetch.historyCallActive());
        HistoricalM1Fetch.stopStrategyIfIdle(context);
        assertEquals(1, stops.get());
    }

    private static void waitForHistoryIdle() throws InterruptedException {
        for (int i = 0; i < 50 && HistoricalM1Fetch.historyCallActive(); i++) {
            Thread.sleep(10L);
        }
    }

    @Test
    public void concurrentAttemptDirectoriesDoNotCollideOrOverwrite() throws Exception {
        Path root = Files.createTempDirectory("tradexa-m1-attempts");
        Path existing = HistoricalM1Fetch.createAttemptDirectory(root, "m1-existing-attempt");
        byte[] marker = "keep-earlier-attempt".getBytes(StandardCharsets.UTF_8);
        Files.write(existing.resolve("marker.txt"), marker);
        ExecutorService pool = Executors.newFixedThreadPool(8);
        try {
            List<Future<Path>> created = new ArrayList<Future<Path>>();
            for (int i = 0; i < 32; i++) {
                created.add(pool.submit(new java.util.concurrent.Callable<Path>() {
                    @Override
                    public Path call() throws Exception {
                        return HistoricalM1Fetch.createAttemptDirectory(root);
                    }
                }));
            }
            Set<String> ids = new HashSet<String>();
            for (Future<Path> future : created) {
                assertTrue(ids.add(future.get().toString()));
            }
            assertEquals(32, ids.size());
        } finally {
            pool.shutdownNow();
        }
        try {
            HistoricalM1Fetch.createAttemptDirectory(root, "m1-existing-attempt");
            fail("collision");
        } catch (java.io.IOException ex) {
            assertTrue(Arrays.equals(marker, Files.readAllBytes(existing.resolve("marker.txt"))));
        }
    }

    @Test
    public void keepsATornDiagnosticLineAndTheNextRecord() throws Exception {
        Path file = Files.createTempDirectory("tradexa-m1-torn").resolve("chunk-diagnostics.jsonl");
        Files.write(file, "torn-record".getBytes(StandardCharsets.UTF_8));
        ChunkFetchDiagnostic.append(file, ChunkFetchDiagnostic.timeout("m1-torn", 1, 60_000L, 60_000L, 5L, 0, "chunk_timeout"));
        String text = new String(Files.readAllBytes(file), StandardCharsets.UTF_8);
        assertTrue(text.startsWith("torn-record\n"));
        assertTrue(text.contains("\n{\"attemptId\":\"m1-torn\""));
    }

    @Test
    public void writesAFallbackDiagnosticWhenThePrimaryFileCannotBeReplaced() throws Exception {
        Path root = Files.createTempDirectory("tradexa-m1-fallback");
        Path attempt = root.resolve("attempt-fallback");
        Files.createDirectories(attempt.resolve("chunk-diagnostics.jsonl"));
        Path output = root.resolve("segment").resolve("candles.csv");
        try {
            HistoricalM1Fetch.collect(new FakeHistory(Mode.EMPTY, 0).proxy(), HistoricalM1Fetch.START_MS, output, attempt, HistoricalM1Fetch.FetchDeadline.start(5_000L), "m1-fallback");
            fail("empty");
        } catch (HistoricalM1Fetch.Fail ex) {
            assertEquals("empty_open_interval", ex.reason);
        }
        String fallback = new String(Files.readAllBytes(attempt.resolve("chunk-diagnostics.fallback.jsonl")), StandardCharsets.UTF_8);
        assertTrue(fallback.contains("\"status\":\"empty_open_interval\""));
        assertFalse(Files.exists(output));
        assertFalse(Files.exists(attempt.resolve("manifest.json")));
    }

    @Test
    public void retriesAnEmptyOpenIntervalOnceAndRecordsBothAttempts() throws Exception {
        Path root = Files.createTempDirectory("tradexa-m1-retry");
        Path output = root.resolve("segment").resolve("candles.csv");
        Path attempt = root.resolve("attempt-retry");
        FakeHistory history = new FakeHistory(Mode.EMPTY_ONCE, 0);
        List<IBar> bars = HistoricalM1Fetch.collect(history.proxy(), utc(2026, 11, 16, 6, 43), output, attempt, HistoricalM1Fetch.FetchDeadline.start(5_000L), "m1-retry");
        assertEquals(2, history.calls.get());
        assertEquals(3, bars.size());
        assertTrue(Files.exists(output));
        String text = new String(Files.readAllBytes(attempt.resolve("chunk-diagnostics.jsonl")), StandardCharsets.UTF_8);
        assertTrue(text.contains("\"status\":\"empty_open_interval\""));
        assertTrue(text.contains("\"status\":\"bars\""));
        assertTrue(text.contains("\"retryCount\":1"));
    }

    @Test
    public void aSecondEmptyResponseFailsTheChunkInsteadOfSkippingIt() throws Exception {
        Failure failure = failOnce(Mode.EMPTY, HistoricalM1Fetch.START_MS, "m1-empty-twice");
        assertEquals("empty_open_interval", failure.reason);
        assertEquals(2, failure.history.calls.get());
        assertTrue(failure.diagnostics.contains("\"status\":\"empty_open_interval\",\"candleCount\":0,\"firstCandleMs\":null,\"lastCandleMs\":null,\"retryCount\":0"));
        assertTrue(failure.diagnostics.contains("\"status\":\"empty_open_interval\",\"candleCount\":0,\"firstCandleMs\":null,\"lastCandleMs\":null,\"retryCount\":1"));
        assertFalse(Files.exists(failure.output));
        assertFalse(Files.exists(failure.attempt.resolve("acquisition-evidence.json")));
        assertFalse(Files.exists(failure.attempt.resolve("manifest.json")));
    }

    @Test
    public void aBoundedRunStopsAtTheChunkLimitAndRecordsAcquisitionEvidence() throws Exception {
        Path root = Files.createTempDirectory("tradexa-m1-bounded");
        Path output = root.resolve("segment").resolve("candles.csv");
        Path attempt = root.resolve("attempt-bounded");
        FakeHistory history = new FakeHistory(Mode.BARS, 0);
        HistoricalM1Fetch.FetchResult result = HistoricalM1Fetch.collectBounded(
                history.proxy(), utc(2026, 11, 16, 18, 40), output, attempt,
                HistoricalM1Fetch.FetchDeadline.start(10_000L), "m1-bounded", HistoricalM1Fetch.START_MS, 1);
        assertEquals(1, history.calls.get());
        assertTrue(result.bounded);
        assertEquals(2, result.plannedChunks);
        assertEquals(1, result.chunks.size());
        assertEquals(360, result.bars.size());
        assertEquals(HistoricalM1Fetch.START_MS, result.bars.get(0).getTime());
        assertEquals(result.endMs, result.bars.get(result.bars.size() - 1).getTime());
        Path evidence = HistoricalM1Fetch.writeAcquisitionEvidence(
                attempt, result, "DEMO", false, HistoricalM1Fetch.fingerprint("demo-account"), true, 1_000L, 2_000L);
        String text = new String(Files.readAllBytes(evidence), StandardCharsets.UTF_8);
        assertTrue(text.contains("\"bounded\":true"));
        assertTrue(text.contains("\"brokerAttested\":false"));
        assertTrue(text.contains("\"plannedChunks\":2"));
        assertTrue(text.contains("\"executedChunks\":1"));
        assertTrue(text.contains("\"accountType\":\"DEMO\""));
        assertTrue(text.contains("\"csvSha256\":\"" + HistoricalM1Fetch.sha256Hex(Files.readAllBytes(output)) + "\""));
        assertFalse(text.contains("demo-account"));
        assertTrue(text.contains("\"accountIdFingerprint\":\"" + HistoricalM1Fetch.fingerprint("demo-account") + "\""));
    }

    @Test
    public void aStartOverrideResumesFromTheSuppliedMinute() throws Exception {
        Path root = Files.createTempDirectory("tradexa-m1-resume");
        Path output = root.resolve("segment").resolve("candles.csv");
        FakeHistory history = new FakeHistory(Mode.BARS, 0);
        long resume = utc(2026, 11, 16, 12, 0);
        HistoricalM1Fetch.FetchResult result = HistoricalM1Fetch.collectBounded(
                history.proxy(), utc(2026, 11, 16, 12, 5), output, root.resolve("attempt-resume"),
                HistoricalM1Fetch.FetchDeadline.start(5_000L), "m1-resume", resume, Integer.MAX_VALUE);
        assertFalse(result.bounded);
        assertEquals(resume, result.bars.get(0).getTime());
        assertEquals(6, result.bars.size());
    }

    @Test
    public void rejectsInvalidStartAndChunkArguments() {
        assertEquals(HistoricalM1Fetch.START_MS, HistoricalM1Fetch.parseStart(Long.toString(HistoricalM1Fetch.START_MS)));
        assertEquals(4, HistoricalM1Fetch.parseMaxChunks("4"));
        assertParseFails("invalid_start", Long.toString(HistoricalM1Fetch.START_MS - 60_000L), null);
        assertParseFails("invalid_start", Long.toString(HistoricalM1Fetch.START_MS + 1L), null);
        assertParseFails("invalid_start", "not-a-number", null);
        assertParseFails("invalid_max_chunks", null, "0");
        assertParseFails("invalid_max_chunks", null, "chunks");
        assertEquals("unavailable", HistoricalM1Fetch.fingerprint(null));
        assertEquals("unavailable", HistoricalM1Fetch.fingerprint(""));
        assertEquals(64, HistoricalM1Fetch.fingerprint("demo-account").length());
    }

    private static void assertParseFails(String reason, String start, String chunks) {
        try {
            if (start != null) {
                HistoricalM1Fetch.parseStart(start);
            } else {
                HistoricalM1Fetch.parseMaxChunks(chunks);
            }
            fail(reason);
        } catch (HistoricalM1Fetch.Fail ex) {
            assertEquals(reason, ex.reason);
        }
    }

    private static List<IBar> loadWeekend(long completed, String attemptId) throws Exception {
        Path root = Files.createTempDirectory("tradexa-m1-weekend");
        Path output = root.resolve("segment").resolve("candles.csv");
        Path attempt = root.resolve(attemptId);
        FakeHistory history = new FakeHistory(Mode.BARS, 0);
        List<IBar> bars = HistoricalM1Fetch.collect(history.proxy(), completed, output, attempt, HistoricalM1Fetch.FetchDeadline.start(20_000L), attemptId);
        assertFalse(history.closedRequested);
        assertTrue(Files.exists(output));
        assertFalse(Files.exists(output.resolveSibling("manifest.json")));
        assertFalse(Files.exists(attempt.resolve("manifest.json")));
        return bars;
    }

    private static Failure failOnce(Mode mode, long completed, String attemptId) throws Exception {
        Path root = Files.createTempDirectory("tradexa-m1-fail");
        Failure failure = new Failure();
        failure.output = root.resolve("segment").resolve("candles.csv");
        failure.attempt = root.resolve(attemptId);
        failure.history = new FakeHistory(mode, 0);
        try {
            HistoricalM1Fetch.collect(failure.history.proxy(), completed, failure.output, failure.attempt, HistoricalM1Fetch.FetchDeadline.start(5_000L), attemptId);
            fail(attemptId);
        } catch (HistoricalM1Fetch.Fail ex) {
            failure.reason = ex.reason;
        }
        failure.diagnostics = new String(Files.readAllBytes(failure.attempt.resolve("chunk-diagnostics.jsonl")), StandardCharsets.UTF_8);
        return failure;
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

    private static final class ManualClock implements HistoricalM1Fetch.NanoClock {
        private long nanos;

        @Override
        public long nanoTime() {
            return nanos;
        }

        private void advance(long millis) {
            nanos += millis * 1_000_000L;
        }
    }

    private enum Mode {
        BARS,
        BLOCK,
        IGNORE,
        BLOCK_INITIAL,
        EXCEPTION,
        NULL,
        EMPTY,
        EMPTY_ONCE,
        GAP
    }

    private static final class Failure {
        private Path output;
        private Path attempt;
        private FakeHistory history;
        private String reason;
        private String diagnostics;
    }

    private static final class FakeHistory implements InvocationHandler {
        private final Mode mode;
        private final int gapOnCall;
        private final AtomicInteger calls = new AtomicInteger();
        private final CountDownLatch entered = new CountDownLatch(1);
        private final CountDownLatch finished = new CountDownLatch(1);
        private final AtomicBoolean hold = new AtomicBoolean(true);
        private boolean closedRequested;

        private FakeHistory(Mode mode, int gapOnCall) {
            this.mode = mode;
            this.gapOnCall = gapOnCall;
        }

        private IHistory proxy() {
            return (IHistory) Proxy.newProxyInstance(IHistory.class.getClassLoader(), new Class<?>[] {IHistory.class}, this);
        }

        @Override
        public Object invoke(Object proxy, Method method, Object[] args) throws Throwable {
            if (method.getDeclaringClass() == Object.class) {
                return objectCall(proxy, method, args);
            }
            if ("getLastTick".equals(method.getName()) && mode == Mode.BLOCK_INITIAL) {
                entered.countDown();
                try {
                    while (hold.get()) {
                        try {
                            Thread.sleep(50L);
                        } catch (InterruptedException ex) {
                            // This fake ignores interruption until the test releases it.
                        }
                    }
                } finally {
                    finished.countDown();
                }
                return null;
            }
            if (!"getBars".equals(method.getName())) {
                return zero(method);
            }
            int call = calls.incrementAndGet();
            long from = ((Long) args[args.length - 2]).longValue();
            long to = ((Long) args[args.length - 1]).longValue();
            for (long time = from; time <= to; time += 60_000L) {
                if (HistoricalChunkPlanner.isClosedMinute(time)) {
                    closedRequested = true;
                    throw new IllegalStateException("closed_minute_requested");
                }
            }
            if (mode == Mode.BLOCK) {
                try {
                    Thread.sleep(15_000L);
                } catch (InterruptedException ex) {
                    return Collections.emptyList();
                }
                return Collections.emptyList();
            }
            if (mode == Mode.IGNORE) {
                entered.countDown();
                try {
                    while (hold.get()) {
                        try {
                            Thread.sleep(50L);
                        } catch (InterruptedException ex) {
                            // Ignore interruption. The fetch must not start another request.
                        }
                    }
                } finally {
                    finished.countDown();
                }
                return Collections.emptyList();
            }
            if (mode == Mode.EXCEPTION) {
                throw new JFException("history failed");
            }
            if (mode == Mode.NULL) {
                return null;
            }
            if (mode == Mode.EMPTY) {
                return Collections.emptyList();
            }
            if (mode == Mode.EMPTY_ONCE && call == 1) {
                return Collections.emptyList();
            }
            boolean gap = mode == Mode.GAP && call == gapOnCall;
            List<IBar> bars = new ArrayList<IBar>();
            for (long time = from; time <= to; time += 60_000L) {
                if (gap && time == from + 60_000L) {
                    continue;
                }
                bars.add(bar(time));
            }
            return bars;
        }

        private static Object objectCall(Object proxy, Method method, Object[] args) {
            if ("toString".equals(method.getName())) {
                return "fake-history";
            }
            if ("hashCode".equals(method.getName())) {
                return Integer.valueOf(System.identityHashCode(proxy));
            }
            return Boolean.valueOf(proxy == args[0]);
        }

        private static Object zero(Method method) {
            Class<?> type = method.getReturnType();
            if (type == boolean.class) {
                return Boolean.FALSE;
            }
            if (type == int.class) {
                return Integer.valueOf(0);
            }
            if (type == long.class) {
                return Long.valueOf(0L);
            }
            if (type == double.class) {
                return Double.valueOf(0d);
            }
            if (List.class.isAssignableFrom(type)) {
                return Collections.emptyList();
            }
            return null;
        }
    }

    private static IBar bar(final long time) {
        return (IBar) Proxy.newProxyInstance(IBar.class.getClassLoader(), new Class<?>[] {IBar.class}, new InvocationHandler() {
            @Override
            public Object invoke(Object proxy, Method method, Object[] args) {
                if (method.getDeclaringClass() == Object.class) {
                    if ("toString".equals(method.getName())) {
                        return Long.toString(time);
                    }
                    if ("hashCode".equals(method.getName())) {
                        return Integer.valueOf(System.identityHashCode(proxy));
                    }
                    return Boolean.valueOf(proxy == args[0]);
                }
                String name = method.getName();
                if ("getTime".equals(name)) {
                    return Long.valueOf(time);
                }
                if ("getOpen".equals(name) || "getHigh".equals(name) || "getLow".equals(name) || "getClose".equals(name)) {
                    return Double.valueOf(1.1d);
                }
                if ("getVolume".equals(name)) {
                    return Double.valueOf(1d);
                }
                Class<?> type = method.getReturnType();
                if (type == boolean.class) {
                    return Boolean.FALSE;
                }
                if (type == int.class) {
                    return Integer.valueOf(0);
                }
                if (type == long.class) {
                    return Long.valueOf(0L);
                }
                if (type == double.class) {
                    return Double.valueOf(0d);
                }
                return null;
            }
        });
    }
}
