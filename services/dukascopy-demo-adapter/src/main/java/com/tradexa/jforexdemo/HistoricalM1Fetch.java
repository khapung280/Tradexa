package com.tradexa.jforexdemo;

import com.dukascopy.api.IAccount;
import com.dukascopy.api.IBar;
import com.dukascopy.api.IContext;
import com.dukascopy.api.IEngine;
import com.dukascopy.api.IHistory;
import com.dukascopy.api.IMessage;
import com.dukascopy.api.IStrategy;
import com.dukascopy.api.ITick;
import com.dukascopy.api.Instrument;
import com.dukascopy.api.JFException;
import com.dukascopy.api.OfferSide;
import com.dukascopy.api.Period;
import com.dukascopy.api.Filter;
import com.dukascopy.api.system.ClientFactory;
import com.dukascopy.api.system.IClient;
import com.dukascopy.api.system.ISystemListener;
import com.dukascopy.api.system.JFAuthenticationException;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Calendar;
import java.util.List;
import java.util.TimeZone;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.lang.management.ManagementFactory;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

/**
 * One read-only DEMO request for EURUSD M1 history.
 * It does not import the production downloader, read legacy credentials, or submit orders.
 */
public final class HistoricalM1Fetch {
    static final long START_MS = 1794811260000L;
    static final long OVERALL_BUDGET_MS = 170000L;
    private static final long MINUTE_MS = HistoricalChunkPlanner.MINUTE_MS;
    private static final AtomicBoolean HISTORY_CALL_ACTIVE = new AtomicBoolean(false);

    static final String CONNECTED = "CONNECTED";
    static final String CONNECT_WAIT_TIMEOUT = "CONNECT_WAIT_TIMEOUT";
    static final String CONNECT_CALLBACK_RECEIVED_BUT_DISCONNECTED = "CONNECT_CALLBACK_RECEIVED_BUT_DISCONNECTED";
    static final String CONNECT_INTERRUPTED = "CONNECT_INTERRUPTED";
    static final String CONNECT_EXCEPTION = "CONNECT_EXCEPTION";

    private HistoricalM1Fetch() {}

    /** The environment flag is not startup authorization. main does not connect while this is false. */
    static boolean brokerConnectPermitted() {
        return false;
    }

    public static void main(String[] args) throws Exception {
        LoggingIsolation.install();
        if (!"true".equals(System.getenv("TRADEXA_HISTORICAL_FETCH_AUTHORIZED"))) {
            fail("historical_fetch_not_authorized");
        }
        if (!brokerConnectPermitted()) {
            fail("historical_startup_not_authorized");
        }
        int code = 1;
        IClient client = null;
        FetchDeadline deadline = FetchDeadline.start(OVERALL_BUDGET_MS);
        ConnectionDiagnostics diagnostics = new ConnectionDiagnostics(deadline);
        diagnostics.record("main_start", "overallBudgetMs", Long.valueOf(OVERALL_BUDGET_MS));
        Path attemptDir = null;
        String failureReason = null;
        String failureClass = null;
        boolean succeeded = false;
        FetchSummary written = null;
        try {
            if (args == null || args.length < 2 || args.length > 4) {
                fail("usage");
            }
            long startMs = args.length >= 3 ? parseStart(args[2]) : START_MS;
            int maxChunks = args.length >= 4 ? parseMaxChunks(args[3]) : Integer.MAX_VALUE;
            Path output = Paths.get(args[0]).toAbsolutePath().normalize();
            attemptDir = Paths.get(args[1]).toAbsolutePath().normalize();
            rejectProtectedPath(output);
            rejectProtectedPath(attemptDir);
            if (output.getParent() != null && attemptDir.startsWith(output.getParent())) {
                fail("attempt_directory_inside_segment");
            }
            if (!Files.isDirectory(attemptDir)) {
                fail("attempt_directory_missing");
            }
            String attemptId = attemptDir.getFileName().toString();
            diagnostics.attach(attemptDir);
            String username = System.getenv("JFOREX_DEMO_USERNAME");
            String password = System.getenv("JFOREX_DEMO_PASSWORD");
            ChunkFetchDiagnostic.installCapture(attemptDir.resolve("sdk-log.txt"), username, password);
            DemoConfig config = DemoConfig.fromEnv(System.getenv());
            String timeoutSource = DemoConfig.connectTimeoutSource(System.getenv());
            diagnostics.record("connect_config", "effectiveConnectTimeoutMs", Long.valueOf(config.connectTimeoutMs), "connectTimeoutSource", timeoutSource);
            if (!config.canAttemptLogin()) {
                fail(config.missingCode());
            }
            diagnostics.phase("client_init");
            diagnostics.record("client_init_start");
            client = ClientFactory.getDefaultInstance();
            Path cacheDir = attemptDir.resolve("sdk-cache");
            Files.createDirectories(cacheDir);
            client.setCacheDirectory(cacheDir.toFile());
            diagnostics.record("client_init_complete");
            final CountDownLatch finished = new CountDownLatch(1);
            final AtomicReference<String> failure = new AtomicReference<String>(null);
            final AtomicReference<FetchSummary> summary = new AtomicReference<FetchSummary>(null);
            String outcome = connectWithin(client, username, password, deadline, config.connectTimeoutMs, timeoutSource, finished, diagnostics);
            if (!CONNECTED.equals(outcome)) {
                remember(attemptDir, ChunkFetchDiagnostic.timeout(attemptId, 0, 0L, 0L, deadline.elapsedMs(), 0, "connect_timeout"));
                fail("connect_timeout");
            }
            if (deadline.remainingMs() <= 0L) {
                fail("overall_fetch_timeout");
            }
            diagnostics.phase("strategy");
            client.setSubscribedInstruments(Collections.singleton(Instrument.EURUSD));
            client.startStrategy(new FetchStrategy(output, attemptDir, attemptId, deadline, failure, summary, finished, startMs, maxChunks));
            long strategyWait = deadline.remainingMs();
            if (strategyWait <= 0L || !finished.await(strategyWait, TimeUnit.MILLISECONDS)) {
                fail("overall_fetch_timeout");
            }
            if (failure.get() != null) {
                fail(failure.get());
            }
            written = summary.get();
            if (written == null) {
                fail("fetch_missing");
            }
            succeeded = true;
        } catch (JFAuthenticationException ex) {
            failureReason = "authentication_failed";
            failureClass = ex.getClass().getSimpleName();
        } catch (Fail ex) {
            failureReason = ex.reason;
        } catch (Exception ex) {
            failureReason = "connection_failed";
            failureClass = ex.getClass().getSimpleName();
        } finally {
            diagnostics.phase("shutdown");
            if (client != null && historyCallActive()) {
                if (attemptDir != null) {
                    String attemptId = attemptDir.getFileName() == null ? "m1" : attemptDir.getFileName().toString();
                    remember(attemptDir, ChunkFetchDiagnostic.timeout(attemptId, 0, 0L, 0L, deadline.elapsedMs(), 0, "history_call_still_running"));
                }
                if (succeeded) {
                    failureReason = "history_call_still_running";
                }
                succeeded = false;
            } else if (client != null && !disconnectWithin(client, deadline)) {
                if (attemptDir != null) {
                    String attemptId = attemptDir.getFileName() == null ? "m1" : attemptDir.getFileName().toString();
                    remember(attemptDir, ChunkFetchDiagnostic.timeout(attemptId, 0, 0L, 0L, deadline.elapsedMs(), 0, "shutdown_timeout"));
                }
                if (succeeded) {
                    failureReason = "shutdown_timeout";
                }
                succeeded = false;
            }
        }
        if (succeeded && written != null) {
            System.out.println("{\"result\":\"ok\",\"accountType\":\"" + written.accountType
                    + "\",\"global\":" + written.global
                    + ",\"from\":" + written.from
                    + ",\"to\":" + written.to
                    + ",\"rows\":" + written.rows + "}");
            code = 0;
        } else {
            System.out.println("{\"result\":\"fail\",\"reason\":\"" + (failureReason == null ? "connection_failed" : failureReason) + "\"}");
        }
        diagnostics.record("main_exit",
                "result", code == 0 ? "ok" : "fail",
                "reason", code == 0 ? null : (failureReason == null ? "connection_failed" : failureReason),
                "exceptionClass", failureClass,
                "exitCode", Integer.valueOf(code),
                "historyCallActive", Boolean.valueOf(historyCallActive()));
        if (historyCallActive()) {
            return;
        }
        System.exit(code);
    }

    /**
     * Registers the listener, calls connect once, and waits for onConnect within the shared deadline.
     * A disconnect during the wait is recorded but does not end the wait.
     * Exceptions are recorded and rethrown unchanged, so the caller's failure reasons stay the same.
     */
    static String connectWithin(
            IClient client,
            String username,
            String password,
            FetchDeadline deadline,
            long timeoutMs,
            String timeoutSource,
            final CountDownLatch finished,
            final ConnectionDiagnostics diagnostics) throws Exception {
        final CountDownLatch connected = new CountDownLatch(1);
        diagnostics.phase("listener");
        client.setSystemListener(new ISystemListener() {
            @Override
            public void onStart(long processId) {
            }

            @Override
            public void onStop(long processId) {
            }

            @Override
            public void onConnect() {
                diagnostics.connectCallback();
                connected.countDown();
            }

            @Override
            public void onDisconnect() {
                diagnostics.disconnectCallback();
                finished.countDown();
            }
        });
        diagnostics.record("listener_registered");
        diagnostics.phase("connect_call");
        diagnostics.record("connect_invoked");
        long callStarted = System.nanoTime();
        try {
            client.connect(DemoConfig.DEMO_JNLP, username, password);
        } catch (Exception ex) {
            connectOutcome(diagnostics, CONNECT_EXCEPTION, 0L, 0L, null, ex);
            throw ex;
        }
        diagnostics.record("connect_returned", "connectCallMs", Long.valueOf(millisSince(callStarted)));
        long wait = connectWaitMs(deadline, timeoutMs);
        diagnostics.phase("connect_wait");
        diagnostics.record("connect_wait_start",
                "waitMs", Long.valueOf(wait),
                "effectiveConnectTimeoutMs", Long.valueOf(timeoutMs),
                "connectTimeoutSource", timeoutSource);
        long waitStarted = System.nanoTime();
        boolean callback;
        try {
            callback = wait > 0L && connected.await(wait, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ex) {
            connectOutcome(diagnostics, CONNECT_INTERRUPTED, wait, millisSince(waitStarted), connectedState(client), ex);
            throw ex;
        }
        if (!callback) {
            connectOutcome(diagnostics, CONNECT_WAIT_TIMEOUT, wait, millisSince(waitStarted), connectedState(client), null);
            return CONNECT_WAIT_TIMEOUT;
        }
        boolean online;
        try {
            online = client.isConnected();
        } catch (RuntimeException ex) {
            connectOutcome(diagnostics, CONNECT_EXCEPTION, wait, millisSince(waitStarted), null, ex);
            throw ex;
        }
        String outcome = online ? CONNECTED : CONNECT_CALLBACK_RECEIVED_BUT_DISCONNECTED;
        connectOutcome(diagnostics, outcome, wait, millisSince(waitStarted), Boolean.valueOf(online), null);
        if (online) {
            diagnostics.phase("connected");
        }
        return outcome;
    }

    private static void connectOutcome(ConnectionDiagnostics diagnostics, String outcome, long waitMs, long waitedMs, Boolean online, Throwable error) {
        diagnostics.record("connect_outcome",
                "outcome", outcome,
                "waitMs", Long.valueOf(waitMs),
                "waitedMs", Long.valueOf(waitedMs),
                "isConnected", online,
                "connectCallbacks", Integer.valueOf(diagnostics.connectCallbacks()),
                "disconnectCallbacks", Integer.valueOf(diagnostics.disconnectCallbacks()),
                "exceptionClass", error == null ? null : error.getClass().getSimpleName());
    }

    /** The client's own state for a diagnostic. A failing read is recorded as unknown. */
    private static Boolean connectedState(IClient client) {
        try {
            return Boolean.valueOf(client.isConnected());
        } catch (RuntimeException ex) {
            return null;
        }
    }

    private static long millisSince(long startedNanos) {
        return TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedNanos);
    }

    static long parseStart(String text) {
        long value;
        try {
            value = Long.parseLong(text);
        } catch (NumberFormatException ex) {
            throw new Fail("invalid_start");
        }
        if (value < START_MS || value % MINUTE_MS != 0L) {
            throw new Fail("invalid_start");
        }
        return value;
    }

    static int parseMaxChunks(String text) {
        int value;
        try {
            value = Integer.parseInt(text);
        } catch (NumberFormatException ex) {
            throw new Fail("invalid_max_chunks");
        }
        if (value < 1) {
            throw new Fail("invalid_max_chunks");
        }
        return value;
    }

    private static void rejectProtectedPath(Path output) {
        String text = output.toString().replace('\\', '/');
        if (text.contains("EURUSD_M1_3y_production") || text.contains("EURUSD_native_timeframes_3y") || text.contains("/historical-segments/")) {
            throw new Fail("output_path_rejected");
        }
    }

    private static void fail(String reason) {
        throw new Fail(reason);
    }

    static final class Fail extends RuntimeException {
        final String reason;

        private Fail(String reason) {
            this.reason = reason;
        }
    }

    private static final class FetchSummary {
        private final String accountType;
        private final boolean global;
        private final long from;
        private final long to;
        private final int rows;

        private FetchSummary(String accountType, boolean global, long from, long to, int rows) {
            this.accountType = accountType;
            this.global = global;
            this.from = from;
            this.to = to;
            this.rows = rows;
        }
    }

    private static final class FetchStrategy implements IStrategy {
        private final Path output;
        private final Path attemptDir;
        private final String attemptId;
        private final FetchDeadline deadline;
        private final AtomicReference<String> failure;
        private final AtomicReference<FetchSummary> summary;
        private final CountDownLatch finished;
        private final long startMs;
        private final int maxChunks;

        private FetchStrategy(Path output, Path attemptDir, String attemptId, FetchDeadline deadline, AtomicReference<String> failure, AtomicReference<FetchSummary> summary, CountDownLatch finished, long startMs, int maxChunks) {
            this.output = output;
            this.attemptDir = attemptDir;
            this.attemptId = attemptId;
            this.deadline = deadline;
            this.failure = failure;
            this.summary = summary;
            this.finished = finished;
            this.startMs = startMs;
            this.maxChunks = maxChunks;
        }

        @Override
        public void onStart(IContext context) {
            try {
                IEngine engine = context.getEngine();
                String accountType = engine == null || engine.getType() == null ? null : engine.getType().name();
                if (!AccountTypeGate.accepted(accountType)) {
                    failure.set(AccountTypeGate.rejectionCode(accountType));
                    return;
                }
                IAccount account = context.getAccount();
                if (account == null) {
                    failure.set("account_unavailable");
                    return;
                }
                if (account.isGlobal()) {
                    failure.set("account_global");
                    return;
                }
                IHistory history = context.getHistory();
                if (deadline.remainingMs() <= 0L) {
                    remember(attemptDir, ChunkFetchDiagnostic.timeout(attemptId, 0, 0L, 0L, deadline.elapsedMs(), 0, "overall_fetch_timeout"));
                    failure.set("overall_fetch_timeout");
                    return;
                }
                long completed;
                try {
                    completed = readCompletedMinute(history, deadline.remainingMs());
                } catch (TimeoutException ex) {
                    remember(attemptDir, ChunkFetchDiagnostic.timeout(attemptId, 0, 0L, 0L, deadline.elapsedMs(), 0, "initial_data_timeout"));
                    failure.set("initial_data_timeout");
                    return;
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    failure.set("history_request_failed");
                    return;
                }
                if (completed < startMs) {
                    failure.set("completed_bar_before_start");
                    return;
                }
                long connectedAtMs = System.currentTimeMillis();
                FetchResult result = collectBounded(history, completed, output, attemptDir, deadline, attemptId, startMs, maxChunks);
                List<IBar> bars = result.bars;
                writeAcquisitionEvidence(
                        attemptDir,
                        result,
                        accountType,
                        account.isGlobal(),
                        fingerprint(account.getAccountId()),
                        account.isConnected(),
                        connectedAtMs,
                        System.currentTimeMillis());
                summary.set(new FetchSummary(accountType, false, bars.get(0).getTime(), bars.get(bars.size() - 1).getTime(), bars.size()));
            } catch (Fail ex) {
                failure.set(ex.reason);
            } catch (JFException ex) {
                failure.set("history_request_failed");
            } catch (RuntimeException ex) {
                failure.set("history_request_failed");
            } catch (IOException ex) {
                failure.set("segment_write_failed");
            } finally {
                finished.countDown();
                stopStrategyIfIdle(context);
            }
        }

        @Override
        public void onTick(Instrument instrument, ITick tick) {
        }

        @Override
        public void onBar(Instrument instrument, Period period, IBar askBar, IBar bidBar) {
        }

        @Override
        public void onMessage(IMessage message) {
        }

        @Override
        public void onAccount(IAccount account) {
        }

        @Override
        public void onStop() {
        }
    }

    static List<IBar> collect(IHistory history, long completed, Path output, Path attemptDir, FetchDeadline deadline, String attemptId) throws JFException, IOException {
        return collectBounded(history, completed, output, attemptDir, deadline, attemptId, START_MS, Integer.MAX_VALUE).bars;
    }

    /**
     * Fetches at most {@code maxChunks} planned requests from {@code startMs}.
     * A failed chunk is retried once while budget remains and no history call is still running.
     * An empty open interval is never skipped: both attempts are recorded and the run fails.
     */
    static FetchResult collectBounded(IHistory history, long completed, Path output, Path attemptDir, FetchDeadline deadline, String attemptId, long startMs, int maxChunks) throws JFException, IOException {
        long openEnd = HistoricalChunkPlanner.latestOpenMinute(completed);
        if (openEnd < startMs) {
            throw new Fail("completed_bar_before_start");
        }
        HistoricalChunkPlanner.Plan plan = HistoricalChunkPlanner.plan(startMs, openEnd);
        int planned = plan.requests.size();
        boolean bounded = maxChunks < planned;
        int executed = bounded ? maxChunks : planned;
        if (executed < 1) {
            throw new Fail("history_empty");
        }
        long endMs = plan.requests.get(executed - 1).toInclusive;
        List<IBar> all = new ArrayList<IBar>();
        List<ChunkRecord> records = new ArrayList<ChunkRecord>();
        try {
            for (int index = 0; index < executed; index++) {
                HistoricalChunkPlanner.Request request = plan.requests.get(index);
                if (HistoricalChunkPlanner.invalidReason(request.fromInclusive, request.toInclusive).length() != 0) {
                    remember(attemptDir, ChunkFetchDiagnostic.invalid(attemptId, index, request.fromInclusive, request.toInclusive));
                    throw new Fail("invalid_request");
                }
                ChunkOutcome outcome = fetchChunk(history, request, index, attemptDir, deadline, attemptId);
                int before = all.size();
                appendChunk(all, outcome.loaded, request.fromInclusive, request.toInclusive);
                records.add(chunkRecord(index, request, all.subList(before, all.size()), outcome.retries));
            }
            if (all.isEmpty()) {
                throw new Fail("history_empty");
            }
            validateSequence(all, startMs, endMs);
        } catch (Fail ex) {
            keepPartial(attemptDir, all);
            throw ex;
        }
        write(output, all);
        return new FetchResult(all, records, startMs, endMs, planned, bounded);
    }

    private static final class ChunkOutcome {
        private final List<IBar> loaded;
        private final int retries;

        private ChunkOutcome(List<IBar> loaded, int retries) {
            this.loaded = loaded;
            this.retries = retries;
        }
    }

    /** One chunk, with at most one recorded retry for a transient failure. */
    private static ChunkOutcome fetchChunk(IHistory history, HistoricalChunkPlanner.Request request, int index, Path attemptDir, FetchDeadline deadline, String attemptId) throws JFException {
        String lastReason = "history_request_failed";
        for (int attempt = 0; attempt <= 1; attempt++) {
            if (!remember(attemptDir, ChunkFetchDiagnostic.pending(attemptId, index, request.fromInclusive, request.toInclusive, attempt))) {
                throw new Fail("diagnostic_write_failed");
            }
            long remaining = deadline.remainingMs();
            long started = System.nanoTime();
            boolean transientFailure;
            try {
                if (remaining <= 0L) {
                    remember(attemptDir, ChunkFetchDiagnostic.timeout(attemptId, index, request.fromInclusive, request.toInclusive, deadline.elapsedMs(), attempt, "overall_fetch_timeout"));
                    throw new Fail("overall_fetch_timeout");
                }
                List<IBar> loaded = requestBars(history, request.fromInclusive, request.toInclusive, remaining);
                long duration = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
                ChunkFetchDiagnostic diagnostic = ChunkFetchDiagnostic.fromBars(attemptId, index, request.fromInclusive, request.toInclusive, duration, attempt, timesOf(loaded));
                if (!remember(attemptDir, diagnostic)) {
                    throw new Fail("diagnostic_write_failed");
                }
                if (!diagnostic.failed()) {
                    return new ChunkOutcome(loaded, attempt);
                }
                lastReason = diagnostic.errorClassification.length() == 0 ? diagnostic.status : diagnostic.errorClassification;
                transientFailure = "empty_open_interval".equals(lastReason) || "null_response".equals(lastReason);
            } catch (TimeoutException ex) {
                remember(attemptDir, ChunkFetchDiagnostic.timeout(attemptId, index, request.fromInclusive, request.toInclusive, TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started), attempt, "chunk_timeout"));
                lastReason = "chunk_timeout";
                transientFailure = true;
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                throw new Fail("history_request_failed");
            } catch (JFException ex) {
                // A thrown exception is a deterministic rejection, not a transient fault: no retry.
                remember(attemptDir, ChunkFetchDiagnostic.apiError(attemptId, index, request.fromInclusive, request.toInclusive, TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started), attempt, ex.getClass().getSimpleName()));
                throw new Fail("api_error");
            }
            if (attempt == 1 || !transientFailure || deadline.remainingMs() <= 0L || historyCallActive()) {
                throw new Fail(lastReason);
            }
        }
        throw new Fail(lastReason);
    }

    static final class ChunkRecord {
        final int index;
        final long fromMs;
        final long toMs;
        final int rows;
        final long firstMs;
        final long lastMs;
        final String sha256;
        final int retries;

        private ChunkRecord(int index, long fromMs, long toMs, int rows, long firstMs, long lastMs, String sha256, int retries) {
            this.index = index;
            this.fromMs = fromMs;
            this.toMs = toMs;
            this.rows = rows;
            this.firstMs = firstMs;
            this.lastMs = lastMs;
            this.sha256 = sha256;
            this.retries = retries;
        }
    }

    static final class FetchResult {
        final List<IBar> bars;
        final List<ChunkRecord> chunks;
        final long startMs;
        final long endMs;
        final int plannedChunks;
        final boolean bounded;

        private FetchResult(List<IBar> bars, List<ChunkRecord> chunks, long startMs, long endMs, int plannedChunks, boolean bounded) {
            this.bars = bars;
            this.chunks = chunks;
            this.startMs = startMs;
            this.endMs = endMs;
            this.plannedChunks = plannedChunks;
            this.bounded = bounded;
        }
    }

    private static ChunkRecord chunkRecord(int index, HistoricalChunkPlanner.Request request, List<IBar> rows, int retries) {
        return new ChunkRecord(
                index,
                request.fromInclusive,
                request.toInclusive,
                rows.size(),
                rows.isEmpty() ? 0L : rows.get(0).getTime(),
                rows.isEmpty() ? 0L : rows.get(rows.size() - 1).getTime(),
                sha256Hex(csvText(rows).getBytes(StandardCharsets.UTF_8)),
                retries);
    }

    /**
     * Locally recorded acquisition evidence for one successful bounded fetch.
     * It binds the authenticated DEMO session facts to the request plan and the returned bytes.
     * It is not a cryptographic broker attestation and never claims to be one.
     */
    static Path writeAcquisitionEvidence(
            Path attemptDir,
            FetchResult result,
            String accountType,
            boolean accountGlobal,
            String accountIdFingerprint,
            boolean accountConnected,
            long connectedAtMs,
            long completedAtMs) throws IOException {
        StringBuilder out = new StringBuilder();
        out.append("{\"schema\":1");
        out.append(",\"attemptId\":\"").append(jsonEscape(attemptDir.getFileName() == null ? "" : attemptDir.getFileName().toString())).append('"');
        out.append(",\"instrument\":\"EURUSD\"");
        out.append(",\"period\":\"ONE_MIN\"");
        out.append(",\"offerSide\":\"BID\"");
        out.append(",\"filter\":\"NO_FILTER\"");
        out.append(",\"accountType\":\"").append(jsonEscape(accountType == null ? "" : accountType)).append('"');
        out.append(",\"accountGlobal\":").append(accountGlobal);
        out.append(",\"accountIdFingerprint\":\"").append(jsonEscape(accountIdFingerprint)).append('"');
        out.append(",\"accountConnected\":").append(accountConnected);
        out.append(",\"connectedAtMs\":").append(connectedAtMs);
        out.append(",\"completedAtMs\":").append(completedAtMs);
        out.append(",\"cacheDirectory\":\"sdk-cache\"");
        out.append(",\"cacheIsolated\":true");
        out.append(",\"startMs\":").append(result.startMs);
        out.append(",\"endMs\":").append(result.endMs);
        out.append(",\"plannedChunks\":").append(result.plannedChunks);
        out.append(",\"executedChunks\":").append(result.chunks.size());
        out.append(",\"bounded\":").append(result.bounded);
        out.append(",\"rowCount\":").append(result.bars.size());
        out.append(",\"firstCandleMs\":").append(result.bars.isEmpty() ? 0L : result.bars.get(0).getTime());
        out.append(",\"lastCandleMs\":").append(result.bars.isEmpty() ? 0L : result.bars.get(result.bars.size() - 1).getTime());
        out.append(",\"csvSha256\":\"").append(sha256Hex(csvText(result.bars).getBytes(StandardCharsets.UTF_8))).append('"');
        out.append(",\"brokerAttested\":false");
        out.append(",\"chunks\":[");
        for (int i = 0; i < result.chunks.size(); i++) {
            ChunkRecord chunk = result.chunks.get(i);
            if (i > 0) {
                out.append(',');
            }
            out.append("{\"index\":").append(chunk.index);
            out.append(",\"fromMs\":").append(chunk.fromMs);
            out.append(",\"toMs\":").append(chunk.toMs);
            out.append(",\"rows\":").append(chunk.rows);
            out.append(",\"firstMs\":").append(chunk.firstMs);
            out.append(",\"lastMs\":").append(chunk.lastMs);
            out.append(",\"sha256\":\"").append(chunk.sha256).append('"');
            out.append(",\"retries\":").append(chunk.retries).append('}');
        }
        out.append("]}");
        Path file = attemptDir.resolve("acquisition-evidence.json");
        Files.write(file, (out.toString() + "\n").getBytes(StandardCharsets.UTF_8));
        return file;
    }

    static String fingerprint(String accountId) {
        if (accountId == null || accountId.length() == 0) {
            return "unavailable";
        }
        return sha256Hex(accountId.getBytes(StandardCharsets.UTF_8));
    }

    static String sha256Hex(byte[] bytes) {
        MessageDigest digest;
        try {
            digest = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("sha256_unavailable", ex);
        }
        byte[] hash = digest.digest(bytes);
        StringBuilder hex = new StringBuilder(hash.length * 2);
        for (int i = 0; i < hash.length; i++) {
            hex.append(Character.forDigit((hash[i] >> 4) & 0xF, 16));
            hex.append(Character.forDigit(hash[i] & 0xF, 16));
        }
        return hex.toString();
    }

    private static String jsonEscape(String value) {
        StringBuilder out = new StringBuilder(value.length());
        for (int i = 0; i < value.length(); i++) {
            char current = value.charAt(i);
            if (current == '"' || current == '\\') {
                out.append('\\').append(current);
            } else if (current < 0x20) {
                out.append(' ');
            } else {
                out.append(current);
            }
        }
        return out.toString();
    }

    /**
     * One history call at a time. A timeout does not clear the active flag
     * until that call returns, so a later request is refused while it runs.
     */
    private static List<IBar> requestBars(final IHistory history, final long from, final long to, long timeoutMs) throws JFException, TimeoutException, InterruptedException {
        return callHistory(new Callable<List<IBar>>() {
            @Override
            public List<IBar> call() throws Exception {
                return history.getBars(Instrument.EURUSD, Period.ONE_MIN, OfferSide.BID, Filter.NO_FILTER, from, to);
            }
        }, timeoutMs);
    }

    static long readCompletedMinute(final IHistory history, long timeoutMs) throws JFException, TimeoutException, InterruptedException {
        Long completed = callHistory(new Callable<Long>() {
            @Override
            public Long call() throws Exception {
                ITick last = history.getLastTick(Instrument.EURUSD);
                if (last == null || last.getTime() <= 0L) {
                    throw new Fail("latest_tick_missing");
                }
                long current = history.getBarStart(Period.ONE_MIN, last.getTime());
                return Long.valueOf(history.getPreviousBarStart(Period.ONE_MIN, current));
            }
        }, timeoutMs);
        return completed == null ? 0L : completed.longValue();
    }

    private static <T> T callHistory(final Callable<T> work, long timeoutMs) throws JFException, TimeoutException, InterruptedException {
        if (!HISTORY_CALL_ACTIVE.compareAndSet(false, true)) {
            throw new Fail("history_call_still_running");
        }
        final AtomicBoolean started = new AtomicBoolean(false);
        final ExecutorService executor = Executors.newSingleThreadExecutor(new ThreadFactory() {
            @Override
            public Thread newThread(Runnable runnable) {
                Thread thread = new Thread(runnable, "tradexa-m1-history");
                thread.setDaemon(true);
                return thread;
            }
        });
        try {
            Future<T> future = executor.submit(new Callable<T>() {
                @Override
                public T call() throws Exception {
                    if (!started.compareAndSet(false, true)) {
                        return null;
                    }
                    try {
                        return work.call();
                    } finally {
                        HISTORY_CALL_ACTIVE.set(false);
                    }
                }
            });
            try {
                return future.get(timeoutMs, TimeUnit.MILLISECONDS);
            } catch (TimeoutException ex) {
                future.cancel(true);
                if (started.compareAndSet(false, true)) {
                    HISTORY_CALL_ACTIVE.set(false);
                }
                throw ex;
            } catch (ExecutionException ex) {
                future.cancel(true);
                Throwable cause = ex.getCause();
                if (cause instanceof JFException) {
                    throw (JFException) cause;
                }
                if (cause instanceof Fail) {
                    throw (Fail) cause;
                }
                if (cause instanceof RuntimeException) {
                    throw (RuntimeException) cause;
                }
                if (cause instanceof Error) {
                    throw (Error) cause;
                }
                throw new JFException(cause == null ? "history_request_failed" : cause.getClass().getSimpleName());
            }
        } finally {
            if (!started.get()) {
                HISTORY_CALL_ACTIVE.set(false);
            }
            executor.shutdown();
        }
    }

    static boolean remember(Path attemptDir, ChunkFetchDiagnostic diagnostic) {
        try {
            ChunkFetchDiagnostic.append(attemptDir.resolve("chunk-diagnostics.jsonl"), diagnostic);
            return true;
        } catch (IOException ex) {
            try {
                ChunkFetchDiagnostic.append(attemptDir.resolve("chunk-diagnostics.fallback.jsonl"), diagnostic);
                return true;
            } catch (IOException second) {
                return false;
            }
        }
    }

    private static void keepPartial(Path attemptDir, List<IBar> bars) {
        if (attemptDir == null || bars.isEmpty()) {
            return;
        }
        Path destination = attemptDir.resolve("candles.partial.csv");
        if (Files.exists(destination)) {
            return;
        }
        Path temporary = attemptDir.resolve("candles.partial." + System.nanoTime() + ".tmp");
        try {
            Files.createDirectories(attemptDir);
            Files.write(temporary, csvText(bars).getBytes(StandardCharsets.UTF_8));
            try {
                Files.move(temporary, destination, StandardCopyOption.ATOMIC_MOVE);
            } catch (AtomicMoveNotSupportedException ex) {
                if (!Files.exists(destination)) {
                    Files.move(temporary, destination);
                }
            } catch (FileAlreadyExistsException ex) {
                Files.deleteIfExists(temporary);
            }
        } catch (IOException ex) {
            // The attempt directory and its diagnostics remain in place.
        }
    }

    private static long[] timesOf(List<IBar> loaded) {
        if (loaded == null) {
            return null;
        }
        long[] times = new long[loaded.size()];
        for (int i = 0; i < loaded.size(); i++) {
            IBar bar = loaded.get(i);
            times[i] = bar == null ? 0L : bar.getTime();
        }
        return times;
    }

    private static Path evidenceDirectory(Path output) {
        Path parent = output.getParent();
        if (parent != null && parent.getParent() != null) {
            return parent.getParent();
        }
        return parent == null ? output.toAbsolutePath().getParent() : parent;
    }

    private static void appendChunk(List<IBar> all, List<IBar> loaded, long from, long to) {
        for (int i = 0; i < loaded.size(); i++) {
            IBar bar = loaded.get(i);
            if (bar == null) {
                throw new Fail("null_bar");
            }
            if (bar.getTime() < from || bar.getTime() > to || bar.getTime() % MINUTE_MS != 0L) {
                throw new Fail("bar_outside_chunk");
            }
            if (!validBar(bar)) {
                throw new Fail("invalid_ohlc");
            }
            if (!all.isEmpty() && bar.getTime() <= all.get(all.size() - 1).getTime()) {
                throw new Fail("duplicate_or_reversed_timestamp");
            }
            all.add(bar);
        }
    }

    private static void validateSequence(List<IBar> bars, long startMs, long endMs) {
        IBar first = bars.get(0);
        IBar last = bars.get(bars.size() - 1);
        if (first.getTime() != startMs || last.getTime() != endMs) {
            throw new Fail("range_mismatch");
        }
        for (int i = 1; i < bars.size(); i++) {
            long previous = bars.get(i - 1).getTime();
            long current = bars.get(i).getTime();
            if (current == previous) {
                throw new Fail("duplicate_timestamp");
            }
            if (current < previous) {
                throw new Fail("reversed_timestamp");
            }
            if (!HistoricalChunkPlanner.continuesHistoricalMinute(previous, current)) {
                throw new Fail("unclassified_gap");
            }
        }
    }

    private static boolean validBar(IBar bar) {
        double open = bar.getOpen();
        double high = bar.getHigh();
        double low = bar.getLow();
        double close = bar.getClose();
        double volume = bar.getVolume();
        return open > 0d && high > 0d && low > 0d && close > 0d && volume >= 0d
                && high >= low && high >= open && high >= close && low <= open && low <= close;
    }

    private static Calendar utc(long time) {
        Calendar calendar = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
        calendar.setTimeInMillis(time);
        return calendar;
    }

    private static void write(Path output, List<IBar> bars) throws IOException {
        Files.createDirectories(output.getParent());
        Path temporary = output.resolveSibling(output.getFileName().toString() + ".partial");
        Files.write(temporary, csvText(bars).getBytes(StandardCharsets.UTF_8));
        try {
            Files.move(temporary, output, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (AtomicMoveNotSupportedException ex) {
            Files.move(temporary, output, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private static String csvText(List<IBar> bars) {
        StringBuilder text = new StringBuilder();
        text.append("time_utc,open,high,low,close,volume\n");
        for (int i = 0; i < bars.size(); i++) {
            IBar bar = bars.get(i);
            text.append(stamp(bar.getTime())).append(',')
                    .append(Double.toString(bar.getOpen())).append(',')
                    .append(Double.toString(bar.getHigh())).append(',')
                    .append(Double.toString(bar.getLow())).append(',')
                    .append(Double.toString(bar.getClose())).append(',')
                    .append(Double.toString(bar.getVolume())).append('\n');
        }
        return text.toString();
    }

    static boolean historyCallActive() {
        return HISTORY_CALL_ACTIVE.get();
    }

    static long connectWaitMs(FetchDeadline deadline, long configuredMs) {
        long remaining = deadline.remainingMs();
        if (remaining <= 0L || configuredMs <= 0L) {
            return 0L;
        }
        return Math.min(configuredMs, remaining);
    }

    static Path createAttemptDirectory(Path attemptsRoot) throws IOException {
        String runtime = ManagementFactory.getRuntimeMXBean().getName();
        int at = runtime.indexOf('@');
        String pid = at > 0 ? runtime.substring(0, at) : "0";
        return createAttemptDirectory(attemptsRoot, "m1-" + pid + "-" + UUID.randomUUID());
    }

    static Path createAttemptDirectory(Path attemptsRoot, String id) throws IOException {
        if (id == null || !id.matches("m1-[a-z0-9-]{8,160}")) {
            throw new IOException("attempt_id_rejected");
        }
        Files.createDirectories(attemptsRoot);
        Path directory = attemptsRoot.resolve(id);
        Files.createDirectory(directory);
        return directory;
    }

    static void stopStrategyIfIdle(IContext context) {
        if (!HISTORY_CALL_ACTIVE.get()) {
            context.stop();
        }
    }

    static boolean disconnectWithin(final IClient client, FetchDeadline deadline) {
        if (HISTORY_CALL_ACTIVE.get() || deadline.remainingMs() <= 0L) {
            return false;
        }
        long wait = deadline.remainingMs();
        final AtomicBoolean called = new AtomicBoolean(false);
        ExecutorService executor = Executors.newSingleThreadExecutor(new ThreadFactory() {
            @Override
            public Thread newThread(Runnable runnable) {
                Thread thread = new Thread(runnable, "tradexa-m1-shutdown");
                thread.setDaemon(true);
                return thread;
            }
        });
        Future<?> future = executor.submit(new Callable<Void>() {
            @Override
            public Void call() {
                if (HISTORY_CALL_ACTIVE.get()) {
                    return null;
                }
                called.set(true);
                client.disconnect();
                return null;
            }
        });
        try {
            future.get(wait, TimeUnit.MILLISECONDS);
            return called.get();
        } catch (TimeoutException ex) {
            future.cancel(true);
            return false;
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return false;
        } catch (ExecutionException ex) {
            return false;
        } finally {
            executor.shutdown();
        }
    }

    interface NanoClock {
        long nanoTime();
    }

    static final class FetchDeadline {
        private final NanoClock clock;
        private final long originNanos;
        private final long budgetNanos;

        private FetchDeadline(NanoClock clock, long budgetMs) {
            this.clock = clock;
            this.originNanos = clock.nanoTime();
            this.budgetNanos = TimeUnit.MILLISECONDS.toNanos(budgetMs);
        }

        static FetchDeadline start(long budgetMs) {
            return start(new NanoClock() {
                @Override
                public long nanoTime() {
                    return System.nanoTime();
                }
            }, budgetMs);
        }

        static FetchDeadline start(NanoClock clock, long budgetMs) {
            return new FetchDeadline(clock, budgetMs);
        }

        long remainingMs() {
            long elapsed = clock.nanoTime() - originNanos;
            if (elapsed < 0L || elapsed >= budgetNanos) {
                return 0L;
            }
            return TimeUnit.NANOSECONDS.toMillis(budgetNanos - elapsed);
        }

        long elapsedMs() {
            long elapsed = clock.nanoTime() - originNanos;
            if (elapsed < 0L) {
                return 0L;
            }
            return TimeUnit.NANOSECONDS.toMillis(elapsed);
        }
    }

    private static String stamp(long time) {
        Calendar calendar = utc(time);
        return String.format(
                "%04d-%02d-%02d %02d:%02d:%02d",
                Integer.valueOf(calendar.get(Calendar.YEAR)),
                Integer.valueOf(calendar.get(Calendar.MONTH) + 1),
                Integer.valueOf(calendar.get(Calendar.DAY_OF_MONTH)),
                Integer.valueOf(calendar.get(Calendar.HOUR_OF_DAY)),
                Integer.valueOf(calendar.get(Calendar.MINUTE)),
                Integer.valueOf(calendar.get(Calendar.SECOND)));
    }
}
