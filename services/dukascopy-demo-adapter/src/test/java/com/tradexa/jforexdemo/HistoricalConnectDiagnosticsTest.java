package com.tradexa.jforexdemo;

import com.dukascopy.api.system.IClient;
import com.dukascopy.api.system.ISystemListener;
import com.dukascopy.api.system.JFAuthenticationException;
import org.apache.log4j.Appender;
import org.apache.log4j.Level;
import org.apache.log4j.Logger;
import org.junit.Test;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.PrintStream;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

public class HistoricalConnectDiagnosticsTest {
    private static final String USERNAME = "demo-user-secret";
    private static final String PASSWORD = "pw-secret-value";

    @Test
    public void callbackBeforeTheTimeoutConnects() throws Exception {
        final Path dir = Files.createTempDirectory("tradexa-connect-ok");
        FakeClient fake = new FakeClient(new ConnectScript() {
            @Override
            public void run(final FakeClient client) {
                client.afterEvent(dir, "connect_wait_start", new Runnable() {
                    @Override
                    public void run() {
                        client.online = true;
                        client.listener.get().onConnect();
                    }
                });
            }
        });
        HistoricalM1Fetch.FetchDeadline deadline = HistoricalM1Fetch.FetchDeadline.start(5_000L);
        CountDownLatch finished = new CountDownLatch(1);
        long started = System.nanoTime();
        String outcome = HistoricalM1Fetch.connectWithin(fake.proxy(), USERNAME, PASSWORD, deadline, 2_000L, "default", finished, attached(dir, deadline));
        assertEquals(HistoricalM1Fetch.CONNECTED, outcome);
        assertTrue(millisSince(started) < 2_000L);
        assertEquals(1, fake.connectCalls.get());
        assertEquals(1L, finished.getCount());
        List<String> lines = lines(dir);
        assertInOrder(lines, "listener_registered", "connect_invoked", "connect_returned", "connect_wait_start", "connect_outcome");
        assertTrue(index(lines, "on_connect") < index(lines, "connect_outcome"));
        String result = line(lines, "connect_outcome");
        assertTrue(result.contains("\"outcome\":\"CONNECTED\""));
        assertTrue(result.contains("\"isConnected\":true"));
        assertTrue(result.contains("\"connectCallbacks\":1"));
        assertTrue(result.contains("\"disconnectCallbacks\":0"));
        assertTrue(result.contains("\"exceptionClass\":null"));
        assertTrue(line(lines, "connect_wait_start").contains("\"waitMs\":2000"));
        assertTrue(line(lines, "on_connect").contains("\"phase\":\"connect_wait\""));
        assertNoSecrets(dir);
    }

    @Test
    public void callbackNeverReceivedTimesOutAfterTheConfiguredWait() throws Exception {
        Path dir = Files.createTempDirectory("tradexa-connect-timeout");
        FakeClient fake = new FakeClient(NOTHING);
        HistoricalM1Fetch.FetchDeadline deadline = HistoricalM1Fetch.FetchDeadline.start(5_000L);
        long started = System.nanoTime();
        String outcome = HistoricalM1Fetch.connectWithin(fake.proxy(), USERNAME, PASSWORD, deadline, 250L, "default", new CountDownLatch(1), attached(dir, deadline));
        assertEquals(HistoricalM1Fetch.CONNECT_WAIT_TIMEOUT, outcome);
        assertTrue(millisSince(started) >= 240L);
        List<String> lines = lines(dir);
        String result = line(lines, "connect_outcome");
        assertTrue(result.contains("\"outcome\":\"CONNECT_WAIT_TIMEOUT\""));
        assertTrue(result.contains("\"waitMs\":250"));
        assertTrue(longField(result, "waitedMs") >= 240L);
        assertTrue(result.contains("\"isConnected\":false"));
        assertTrue(result.contains("\"connectCallbacks\":0"));
        assertTrue(result.contains("\"phase\":\"connect_wait\""));
        assertEquals(-1, index(lines, "on_connect"));
        assertNoSecrets(dir);
    }

    @Test
    public void callbackWithADisconnectedClientIsReportedSeparately() throws Exception {
        final Path dir = Files.createTempDirectory("tradexa-connect-offline");
        FakeClient fake = new FakeClient(new ConnectScript() {
            @Override
            public void run(final FakeClient client) {
                client.afterEvent(dir, "connect_wait_start", new Runnable() {
                    @Override
                    public void run() {
                        client.listener.get().onConnect();
                    }
                });
            }
        });
        HistoricalM1Fetch.FetchDeadline deadline = HistoricalM1Fetch.FetchDeadline.start(5_000L);
        String outcome = HistoricalM1Fetch.connectWithin(fake.proxy(), USERNAME, PASSWORD, deadline, 2_000L, "default", new CountDownLatch(1), attached(dir, deadline));
        assertEquals(HistoricalM1Fetch.CONNECT_CALLBACK_RECEIVED_BUT_DISCONNECTED, outcome);
        String result = line(lines(dir), "connect_outcome");
        assertTrue(result.contains("\"outcome\":\"CONNECT_CALLBACK_RECEIVED_BUT_DISCONNECTED\""));
        assertTrue(result.contains("\"isConnected\":false"));
        assertTrue(result.contains("\"connectCallbacks\":1"));
        assertNoSecrets(dir);
    }

    @Test
    public void disconnectDuringTheWaitIsRecordedAndDoesNotEndTheWait() throws Exception {
        final Path dir = Files.createTempDirectory("tradexa-connect-drop");
        FakeClient fake = new FakeClient(new ConnectScript() {
            @Override
            public void run(final FakeClient client) {
                client.afterEvent(dir, "connect_wait_start", new Runnable() {
                    @Override
                    public void run() {
                        client.listener.get().onDisconnect();
                    }
                });
            }
        });
        HistoricalM1Fetch.FetchDeadline deadline = HistoricalM1Fetch.FetchDeadline.start(5_000L);
        CountDownLatch finished = new CountDownLatch(1);
        long started = System.nanoTime();
        String outcome = HistoricalM1Fetch.connectWithin(fake.proxy(), USERNAME, PASSWORD, deadline, 400L, "default", finished, attached(dir, deadline));
        assertEquals(HistoricalM1Fetch.CONNECT_WAIT_TIMEOUT, outcome);
        assertTrue(millisSince(started) >= 390L);
        assertEquals(0L, finished.getCount());
        List<String> lines = lines(dir);
        assertTrue(line(lines, "on_disconnect").contains("\"phase\":\"connect_wait\""));
        String result = line(lines, "connect_outcome");
        assertTrue(result.contains("\"disconnectCallbacks\":1"));
        assertTrue(result.contains("\"connectCallbacks\":0"));
        assertTrue(longField(result, "waitedMs") >= 390L);
        assertNoSecrets(dir);
    }

    @Test
    public void interruptedWaitIsRecordedAndRethrown() throws Exception {
        final Path dir = Files.createTempDirectory("tradexa-connect-interrupt");
        final FakeClient fake = new FakeClient(NOTHING);
        final HistoricalM1Fetch.FetchDeadline deadline = HistoricalM1Fetch.FetchDeadline.start(10_000L);
        final ConnectionDiagnostics diagnostics = attached(dir, deadline);
        final AtomicReference<Throwable> thrown = new AtomicReference<Throwable>();
        Thread worker = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    HistoricalM1Fetch.connectWithin(fake.proxy(), USERNAME, PASSWORD, deadline, 5_000L, "default", new CountDownLatch(1), diagnostics);
                } catch (Throwable ex) {
                    thrown.set(ex);
                }
            }
        });
        worker.start();
        assertTrue(waitForEvent(dir, "connect_wait_start", 2_000L));
        worker.interrupt();
        worker.join(2_000L);
        assertFalse(worker.isAlive());
        assertTrue(thrown.get() instanceof InterruptedException);
        String result = line(lines(dir), "connect_outcome");
        assertTrue(result.contains("\"outcome\":\"CONNECT_INTERRUPTED\""));
        assertTrue(result.contains("\"exceptionClass\":\"InterruptedException\""));
        assertTrue(result.contains("\"isConnected\":false"));
        assertNoSecrets(dir);
    }

    @Test
    public void connectExceptionIsRecordedByClassAndRethrownUnchanged() throws Exception {
        Path dir = Files.createTempDirectory("tradexa-connect-exception");
        final JFAuthenticationException rejected = new JFAuthenticationException("login rejected for " + USERNAME + " with " + PASSWORD);
        FakeClient fake = new FakeClient(new ConnectScript() {
            @Override
            public void run(FakeClient client) throws Exception {
                throw rejected;
            }
        });
        HistoricalM1Fetch.FetchDeadline deadline = HistoricalM1Fetch.FetchDeadline.start(5_000L);
        try {
            HistoricalM1Fetch.connectWithin(fake.proxy(), USERNAME, PASSWORD, deadline, 2_000L, "default", new CountDownLatch(1), attached(dir, deadline));
            fail("connect");
        } catch (JFAuthenticationException ex) {
            assertSame(rejected, ex);
        }
        List<String> lines = lines(dir);
        String result = line(lines, "connect_outcome");
        assertTrue(result.contains("\"outcome\":\"CONNECT_EXCEPTION\""));
        assertTrue(result.contains("\"exceptionClass\":\"JFAuthenticationException\""));
        assertTrue(result.contains("\"phase\":\"connect_call\""));
        assertEquals(-1, index(lines, "connect_returned"));
        assertEquals(-1, index(lines, "connect_wait_start"));
        assertFalse(text(dir).contains("login rejected"));
        assertNoSecrets(dir);

        Path runtimeDir = Files.createTempDirectory("tradexa-connect-runtime");
        FakeClient failing = new FakeClient(new ConnectScript() {
            @Override
            public void run(FakeClient client) {
                throw new IllegalStateException("token=" + PASSWORD);
            }
        });
        try {
            HistoricalM1Fetch.connectWithin(failing.proxy(), USERNAME, PASSWORD, deadline, 2_000L, "default", new CountDownLatch(1), attached(runtimeDir, deadline));
            fail("runtime");
        } catch (IllegalStateException ex) {
            assertTrue(ex.getMessage().contains(PASSWORD));
        }
        assertTrue(line(lines(runtimeDir), "connect_outcome").contains("\"exceptionClass\":\"IllegalStateException\""));
        assertNoSecrets(runtimeDir);
    }

    @Test
    public void effectiveTimeoutComesFromTheDefaultOrAValidOverride() {
        Map<String, String> env = new HashMap<String, String>();
        assertEquals(30_000L, DemoConfig.fromEnv(env).connectTimeoutMs);
        assertEquals("default", DemoConfig.connectTimeoutSource(env));
        env.put("TRADEXA_JFOREX_CONNECT_TIMEOUT_MS", "90000");
        assertEquals(90_000L, DemoConfig.fromEnv(env).connectTimeoutMs);
        assertEquals("environment", DemoConfig.connectTimeoutSource(env));
        env.put("TRADEXA_JFOREX_CONNECT_TIMEOUT_MS", " 45000 ");
        assertEquals(45_000L, DemoConfig.fromEnv(env).connectTimeoutMs);
        assertEquals("environment", DemoConfig.connectTimeoutSource(env));
        env.put("TRADEXA_JFOREX_CONNECT_TIMEOUT_MS", "   ");
        assertEquals(30_000L, DemoConfig.fromEnv(env).connectTimeoutMs);
        assertEquals("default", DemoConfig.connectTimeoutSource(env));
        for (String invalid : Arrays.asList("0", "-5", "abc", "90000ms", "1.5", "9223372036854775808")) {
            env.put("TRADEXA_JFOREX_CONNECT_TIMEOUT_MS", invalid);
            assertEquals(invalid, 30_000L, DemoConfig.fromEnv(env).connectTimeoutMs);
            assertEquals(invalid, "environment_invalid", DemoConfig.connectTimeoutSource(env));
        }
    }

    @Test
    public void connectWaitIsClampedToTheSharedDeadline() throws Exception {
        Path dir = Files.createTempDirectory("tradexa-connect-clamp");
        HistoricalM1Fetch.FetchDeadline deadline = HistoricalM1Fetch.FetchDeadline.start(300L);
        long started = System.nanoTime();
        String outcome = HistoricalM1Fetch.connectWithin(new FakeClient(NOTHING).proxy(), USERNAME, PASSWORD, deadline, 90_000L, "environment", new CountDownLatch(1), attached(dir, deadline));
        assertEquals(HistoricalM1Fetch.CONNECT_WAIT_TIMEOUT, outcome);
        assertTrue(millisSince(started) < 2_000L);
        String start = line(lines(dir), "connect_wait_start");
        assertTrue(longField(start, "waitMs") <= 300L);
        assertTrue(start.contains("\"effectiveConnectTimeoutMs\":90000"));
        assertTrue(start.contains("\"connectTimeoutSource\":\"environment\""));

        Path spent = Files.createTempDirectory("tradexa-connect-spent");
        ManualClock clock = new ManualClock();
        HistoricalM1Fetch.FetchDeadline expired = HistoricalM1Fetch.FetchDeadline.start(clock, 1_000L);
        clock.advance(1_000L);
        long immediate = System.nanoTime();
        assertEquals(HistoricalM1Fetch.CONNECT_WAIT_TIMEOUT, HistoricalM1Fetch.connectWithin(new FakeClient(NOTHING).proxy(), USERNAME, PASSWORD, expired, 30_000L, "default", new CountDownLatch(1), attached(spent, expired)));
        assertTrue(millisSince(immediate) < 1_000L);
        String result = line(lines(spent), "connect_outcome");
        assertTrue(result.contains("\"waitMs\":0"));
        assertTrue(result.contains("\"remainingMs\":0"));
    }

    @Test
    public void javaBudgetEndsBeforeTheNodeKillPoint() {
        long nodeHardDeadlineMs = 180_000L;
        long nodeShutdownWaitMs = 5_000L;
        assertEquals(170_000L, HistoricalM1Fetch.OVERALL_BUDGET_MS);
        assertTrue(HistoricalM1Fetch.OVERALL_BUDGET_MS < nodeHardDeadlineMs - nodeShutdownWaitMs);
        HistoricalM1Fetch.FetchDeadline fresh = HistoricalM1Fetch.FetchDeadline.start(new ManualClock(), HistoricalM1Fetch.OVERALL_BUDGET_MS);
        assertEquals(HistoricalM1Fetch.OVERALL_BUDGET_MS, HistoricalM1Fetch.connectWaitMs(fresh, Long.MAX_VALUE));
        assertEquals(DemoConfig.DEFAULT_CONNECT_TIMEOUT_MS, HistoricalM1Fetch.connectWaitMs(fresh, DemoConfig.DEFAULT_CONNECT_TIMEOUT_MS));
    }

    @Test
    public void recordsAreTimestampedAndKeptUntilTheAttemptDirectoryIsKnown() throws Exception {
        Path dir = Files.createTempDirectory("tradexa-connect-buffer");
        ManualClock clock = new ManualClock();
        HistoricalM1Fetch.FetchDeadline deadline = HistoricalM1Fetch.FetchDeadline.start(clock, 170_000L);
        ConnectionDiagnostics diagnostics = new ConnectionDiagnostics(deadline, new ConnectionDiagnostics.WallClock() {
            @Override
            public long currentTimeMillis() {
                return 1795070400000L;
            }
        });
        diagnostics.record("main_start", "overallBudgetMs", Long.valueOf(170_000L));
        assertFalse(Files.exists(dir.resolve(ConnectionDiagnostics.FILE)));
        clock.advance(2_500L);
        diagnostics.attach(dir);
        diagnostics.record("client_init_start");
        List<String> lines = lines(dir);
        assertEquals(2, lines.size());
        assertTrue(lines.get(0).startsWith("{\"seq\":1,\"event\":\"main_start\",\"phase\":\"startup\""));
        assertTrue(lines.get(0).contains("\"at\":\"2026-11-19T06:40:00Z\""));
        assertTrue(lines.get(0).contains("\"atMs\":1795070400000"));
        assertTrue(lines.get(0).contains("\"elapsedMs\":0,\"remainingMs\":170000"));
        assertTrue(lines.get(1).startsWith("{\"seq\":2,\"event\":\"client_init_start\""));
        assertTrue(lines.get(1).contains("\"elapsedMs\":2500,\"remainingMs\":167500"));
    }

    @Test
    public void sanitizedLogTextDropsCredentialsSessionIdsAndPayloads() {
        List<String> secrets = Arrays.asList(USERNAME, PASSWORD);
        String authorized = ChunkFetchDiagnostic.sanitizeLog("[client] Received AUTHORIZED notification from the authorization provider. SessionId [a1b2c3d4], userName [" + USERNAME + "]", secrets);
        assertFalse(authorized.contains("a1b2c3d4"));
        assertFalse(authorized.contains(USERNAME));
        assertTrue(authorized.contains("SessionId=[redacted]"));
        String payload = ChunkFetchDiagnostic.sanitizeLog("[client] TransportClient not connected, message: AccountInfoMessage{balance=5, accountLoginId=abc}", secrets);
        assertTrue(payload.endsWith("message: [redacted]"));
        assertFalse(payload.contains("balance"));
        assertFalse(ChunkFetchDiagnostic.sanitizeLog("[client] Sending primary connection ping request: PingRequestMessage{x=1}", secrets).contains("PingRequestMessage"));
        assertFalse(ChunkFetchDiagnostic.sanitizeLog("login=someone token=abc ticket [xyz]", secrets).matches(".*(someone|abc|xyz).*"));
        assertFalse(ChunkFetchDiagnostic.sanitizeLog("contact trader@example.com", secrets).contains("trader@example.com"));
        assertFalse(ChunkFetchDiagnostic.sanitizeLog("opaque AbCdEfGhIjKlMnOpQrStUvWxYz0123456789 end", secrets).contains("AbCdEfGhIjKlMnOpQrStUvWxYz0123456789"));
        assertFalse(ChunkFetchDiagnostic.sanitizeLog("free text " + PASSWORD + " here", secrets).contains(PASSWORD));
        assertFalse(ChunkFetchDiagnostic.sanitizeLog("account 123456789", secrets).contains("123456789"));
        assertEquals("[client] SSL handshake timeout", ChunkFetchDiagnostic.sanitizeLog("[client] SSL handshake timeout", secrets));
        assertEquals("[client] performing reconnect delay [5000] ms to server [demo3.example.com/10.1.2.3:443]",
                ChunkFetchDiagnostic.sanitizeLog("[client] performing reconnect delay [5000] ms to server [demo3.example.com/10.1.2.3:443]", secrets));
        assertEquals("", ChunkFetchDiagnostic.sanitizeLog(null, secrets));
    }

    @Test
    public void captureKeepsTransportInfoAndWarnWithoutTouchingStderrOrTheRootLevel() throws Exception {
        PrintStream originalErr = System.err;
        ByteArrayOutputStream errBytes = new ByteArrayOutputStream();
        Appender appender = null;
        try {
            System.setErr(new PrintStream(errBytes, true, "UTF-8"));
            // Must run before any other log4j call, or log4j loads the SDK log4j.xml and its file appender.
            LoggingIsolation.install();
            errBytes.reset();
            Path dir = Files.createTempDirectory("tradexa-sdk-capture");
            Path file = dir.resolve("sdk-log.txt");
            appender = ChunkFetchDiagnostic.installCapture(file, USERNAME, PASSWORD);
            Logger connector = Logger.getLogger("com.dukascopy.dds4.transport.client.netty.ClientConnector");
            connector.info("[client] SSL handshake timeout");
            connector.warn("[client] Primary session ping timeout 5000ms. Disconnecting...");
            connector.info("[client] Authorize task in queue, server address [" + USERNAME + "], transport name [" + PASSWORD + "]");
            connector.debug("[client] Received AUTHORIZED notification from the authorization provider. SessionId [abc], userName [" + USERNAME + "]");
            Logger.getLogger("com.dukascopy.api.impl.connect.DCClientImpl").info("other info " + USERNAME);
            Logger.getLogger("com.dukascopy.api.instrument.Instrumentarium").error("Received pip value is different than predefined for instrument [EUR/THB]");
            List<String> lines = Files.readAllLines(file, StandardCharsets.UTF_8);
            assertEquals(4, lines.size());
            Pattern stamped = Pattern.compile("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d+)?Z (INFO|WARN|ERROR) \\S+ .*$");
            for (String line : lines) {
                assertTrue(line, stamped.matcher(line).matches());
            }
            assertTrue(lines.get(0).endsWith(" INFO com.dukascopy.dds4.transport.client.netty.ClientConnector [client] SSL handshake timeout"));
            assertTrue(lines.get(1).contains(" WARN com.dukascopy.dds4.transport.client.netty.ClientConnector [client] Primary session ping timeout 5000ms"));
            assertTrue(lines.get(2).contains("Authorize task in queue"));
            assertTrue(lines.get(3).endsWith(" ERROR com.dukascopy.api.instrument.Instrumentarium Received pip value is different than predefined for instrument [EUR/THB]"));
            String text = new String(Files.readAllBytes(file), StandardCharsets.UTF_8);
            assertFalse(text.contains(USERNAME));
            assertFalse(text.contains(PASSWORD));
            assertFalse(text.contains("AUTHORIZED"));
            assertFalse(text.contains("other info"));
            assertEquals(Level.ERROR, Logger.getRootLogger().getLevel());
            String stderr = errBytes.toString("UTF-8");
            assertFalse(stderr.contains("INFO"));
            assertFalse(stderr.contains("WARN"));
            assertFalse(stderr.contains("handshake"));
            assertFalse(stderr.contains("secret"));
        } finally {
            if (appender != null) {
                Logger.getRootLogger().removeAppender(appender);
            }
            Logger.getLogger(ChunkFetchDiagnostic.TRANSPORT_LOGGER).setLevel(null);
            System.setErr(originalErr);
        }
    }

    @Test
    public void transportCaptureStopsAtItsLineLimit() throws Exception {
        Appender appender = null;
        PrintStream originalErr = System.err;
        try {
            System.setErr(new PrintStream(new ByteArrayOutputStream(), true, "UTF-8"));
            // Must run before any other log4j call, or log4j loads the SDK log4j.xml and its file appender.
            LoggingIsolation.install();
            Path dir = Files.createTempDirectory("tradexa-sdk-limit");
            Path file = dir.resolve("sdk-log.txt");
            appender = ChunkFetchDiagnostic.installCapture(file);
            Logger client = Logger.getLogger("com.dukascopy.dds4.transport.client.netty.TransportClient");
            for (int i = 0; i < ChunkFetchDiagnostic.TRANSPORT_LINE_LIMIT + 25; i++) {
                client.info("[client] performing reconnect to server [demo]");
            }
            Logger.getLogger("com.dukascopy.api.instrument.Instrumentarium").error("still captured");
            List<String> lines = Files.readAllLines(file, StandardCharsets.UTF_8);
            assertEquals(ChunkFetchDiagnostic.TRANSPORT_LINE_LIMIT + 2, lines.size());
            assertTrue(lines.get(ChunkFetchDiagnostic.TRANSPORT_LINE_LIMIT).endsWith(" WARN tradexa transport_capture_limit_reached"));
            assertTrue(lines.get(lines.size() - 1).endsWith(" ERROR com.dukascopy.api.instrument.Instrumentarium still captured"));
        } finally {
            if (appender != null) {
                Logger.getRootLogger().removeAppender(appender);
            }
            Logger.getLogger(ChunkFetchDiagnostic.TRANSPORT_LOGGER).setLevel(null);
            System.setErr(originalErr);
        }
    }

    private static final ConnectScript NOTHING = new ConnectScript() {
        @Override
        public void run(FakeClient client) {
        }
    };

    private interface ConnectScript {
        void run(FakeClient client) throws Exception;
    }

    private static final class FakeClient implements InvocationHandler {
        private final ConnectScript script;
        private final AtomicReference<ISystemListener> listener = new AtomicReference<ISystemListener>();
        private final AtomicInteger connectCalls = new AtomicInteger();
        private volatile boolean online;

        private FakeClient(ConnectScript script) {
            this.script = script;
        }

        private IClient proxy() {
            return (IClient) Proxy.newProxyInstance(IClient.class.getClassLoader(), new Class<?>[] {IClient.class}, this);
        }

        @Override
        public Object invoke(Object proxy, Method method, Object[] args) throws Throwable {
            if (method.getDeclaringClass() == Object.class) {
                if ("toString".equals(method.getName())) {
                    return "fake-client";
                }
                if ("hashCode".equals(method.getName())) {
                    return Integer.valueOf(System.identityHashCode(proxy));
                }
                return Boolean.valueOf(proxy == args[0]);
            }
            String name = method.getName();
            if ("setSystemListener".equals(name)) {
                listener.set((ISystemListener) args[0]);
                return null;
            }
            if ("connect".equals(name)) {
                connectCalls.incrementAndGet();
                script.run(this);
                return null;
            }
            if ("isConnected".equals(name)) {
                return Boolean.valueOf(online);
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
            return null;
        }

        private void afterEvent(final Path dir, final String event, final Runnable action) {
            Thread thread = new Thread(new Runnable() {
                @Override
                public void run() {
                    try {
                        if (waitForEvent(dir, event, 2_000L)) {
                            action.run();
                        }
                    } catch (Exception ex) {
                        // The test assertions report a missing callback.
                    }
                }
            }, "fake-sdk-callback");
            thread.setDaemon(true);
            thread.start();
        }
    }

    private static final class ManualClock implements HistoricalM1Fetch.NanoClock {
        private long now = 1_000_000L;

        @Override
        public long nanoTime() {
            return now;
        }

        private void advance(long millis) {
            now += TimeUnit.MILLISECONDS.toNanos(millis);
        }
    }

    private static ConnectionDiagnostics attached(Path dir, HistoricalM1Fetch.FetchDeadline deadline) {
        ConnectionDiagnostics diagnostics = new ConnectionDiagnostics(deadline);
        diagnostics.attach(dir);
        return diagnostics;
    }

    private static boolean waitForEvent(Path dir, String event, long timeoutMs) throws Exception {
        long end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs);
        while (System.nanoTime() < end) {
            if (Files.exists(dir.resolve(ConnectionDiagnostics.FILE)) && index(lines(dir), event) >= 0) {
                return true;
            }
            Thread.sleep(5L);
        }
        return false;
    }

    private static List<String> lines(Path dir) throws IOException {
        Path file = dir.resolve(ConnectionDiagnostics.FILE);
        if (!Files.exists(file)) {
            return Collections.emptyList();
        }
        return Files.readAllLines(file, StandardCharsets.UTF_8);
    }

    private static String text(Path dir) throws IOException {
        return new String(Files.readAllBytes(dir.resolve(ConnectionDiagnostics.FILE)), StandardCharsets.UTF_8);
    }

    private static int index(List<String> lines, String event) {
        for (int i = 0; i < lines.size(); i++) {
            if (lines.get(i).contains("\"event\":\"" + event + "\"")) {
                return i;
            }
        }
        return -1;
    }

    private static String line(List<String> lines, String event) {
        int at = index(lines, event);
        assertTrue("missing " + event, at >= 0);
        return lines.get(at);
    }

    private static void assertInOrder(List<String> lines, String... events) {
        int previous = -1;
        for (String event : events) {
            int at = index(lines, event);
            assertTrue(event, at > previous);
            previous = at;
        }
    }

    private static long longField(String line, String field) {
        Matcher matcher = Pattern.compile("\"" + field + "\":(-?\\d+)").matcher(line);
        assertTrue(field, matcher.find());
        return Long.parseLong(matcher.group(1));
    }

    private static void assertNoSecrets(Path dir) throws IOException {
        String text = text(dir);
        assertFalse(text.contains(USERNAME));
        assertFalse(text.contains(PASSWORD));
    }

    private static long millisSince(long started) {
        return TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
    }
}
