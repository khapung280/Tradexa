package com.tradexa.jforexdemo;

import org.junit.Test;

import java.io.File;
import java.io.IOException;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class StageOneTest {
    private static final long NOW = 1_763_640_000_000L;

    @Test
    public void demoAccountIsAcceptedAndLiveTestUnknownAreRejected() throws Exception {
        assertTrue(AccountTypeGate.accepted("DEMO"));
        assertEquals("live_rejected", AccountTypeGate.rejectionCode("LIVE"));
        assertEquals("test_rejected", AccountTypeGate.rejectionCode("TEST"));
        assertEquals("account_type_unverified", AccountTypeGate.rejectionCode(null));
        assertEquals("account_type_unverified", AccountTypeGate.rejectionCode("OTHER"));

        Map<String, Object> live = start(scripted("LIVE"), enabledConfig());
        assertEquals(Boolean.FALSE, live.get("ok"));
        assertEquals("live_rejected", live.get("code"));
        assertEquals("rejected", live.get("connection"));

        Map<String, Object> test = start(scripted("TEST"), enabledConfig());
        assertEquals("test_rejected", test.get("code"));

        Map<String, Object> unknown = start(scripted(null), enabledConfig());
        assertEquals("account_type_unverified", unknown.get("code"));
    }

    @Test
    public void missingFlagsAndCredentialsDoNotOpenASession() throws Exception {
        RecordingFactory factory = scripted("DEMO");
        ProtocolServer disabled = new ProtocolServer(disabledConfig(), factory, new StringWriter());
        disabled.handle(request("1", "start"));
        assertEquals(0, factory.opened);
        assertEquals("authorization_disabled", DemoConfig.fromEnv(java.util.Collections.<String, String>emptyMap()).missingCode());
        DemoConfig credentials = new DemoConfig(true, true, false, true, 15_000L, 10_000L, 1_000L, 3);
        assertEquals("credentials_missing", credentials.missingCode());
        assertFalse(credentials.canAttemptLogin());
    }

    @Test
    public void quotesRejectMissingCrossedFutureAndStalePrices() {
        assertEquals("ok", QuoteCheck.evaluate("EURUSD", 1.1d, 1.1002d, NOW, NOW, 15_000L).reason);
        assertEquals("missing_bid", QuoteCheck.evaluate("EURUSD", null, 1.1d, NOW, NOW, 15_000L).reason);
        assertEquals("missing_ask", QuoteCheck.evaluate("EURUSD", 1.1d, null, NOW, NOW, 15_000L).reason);
        assertEquals("non_positive_price", QuoteCheck.evaluate("EURUSD", 0d, 1.1d, NOW, NOW, 15_000L).reason);
        assertEquals("non_positive_price", QuoteCheck.evaluate("EURUSD", -1d, 1.1d, NOW, NOW, 15_000L).reason);
        assertEquals("crossed", QuoteCheck.evaluate("EURUSD", 1.2d, 1.1d, NOW, NOW, 15_000L).reason);
        assertEquals("crossed", QuoteCheck.evaluate("EURUSD", 1.1d, 1.1d, NOW, NOW, 15_000L).reason);
        assertFalse(QuoteCheck.evaluate("EURUSD", 1.2d, 1.1d, NOW, NOW, 15_000L).fresh);
        assertEquals("invalid_timestamp", QuoteCheck.evaluate("EURUSD", 1.1d, 1.1002d, 0L, NOW, 15_000L).reason);
        assertEquals("future_timestamp", QuoteCheck.evaluate("EURUSD", 1.1d, 1.1002d, NOW + 10_000L, NOW, 15_000L).reason);
        assertEquals("stale", QuoteCheck.evaluate("EURUSD", 1.1d, 1.1002d, NOW - 60_000L, NOW, 15_000L).reason);
        assertEquals("subscription_failed", QuoteCheck.evaluate("GBPUSD", 1.1d, 1.1002d, NOW, NOW, 15_000L).reason);
    }

    @Test
    public void accountEquityIsNeverInventedAndGlobalStatusIsPreserved() {
        AccountSnapshot missing = AccountSnapshot.of("DEMO", null, "USD", null, null, null, null, NOW, NOW, 10_000L);
        assertEquals("missing", missing.equityStatus);
        assertFalse(missing.fresh);
        AccountSnapshot zero = AccountSnapshot.of("DEMO", Boolean.FALSE, "USD", 10d, 0d, null, 100d, NOW, NOW, 10_000L);
        assertEquals("zero", zero.equityStatus);
        AccountSnapshot negative = AccountSnapshot.of("DEMO", Boolean.TRUE, "USD", 10d, -5d, 1d, 100d, NOW, NOW, 10_000L);
        assertEquals("negative", negative.equityStatus);
        assertEquals(Boolean.TRUE, negative.global);
        AccountSnapshot stale = AccountSnapshot.of("DEMO", Boolean.FALSE, "USD", 10d, 20d, 1d, 100d, NOW - 30_000L, NOW, 10_000L);
        assertEquals("stale", stale.equityStatus);
        assertFalse(stale.fresh);
        AccountSnapshot valid = AccountSnapshot.of("DEMO", Boolean.FALSE, "USD", 10d, 20d, 1d, 100d, NOW, NOW, 10_000L);
        assertEquals("valid", valid.equityStatus);
        assertTrue(valid.fresh);
        assertEquals("previous_end_of_day", "previous_end_of_day");
    }

    @Test
    public void protocolRejectsOrdersInvalidJsonAndSupportsAReadOnlyDemoFlow() throws Exception {
        String demo = run(scripted("DEMO"), enabledConfig());
        Map<String, Object> ok = JsonLine.parse(last(demo));
        assertEquals(Boolean.TRUE, ok.get("ok"));
        assertEquals("connected", ok.get("connection"));
        assertTrue(demo.contains("\"name\":\"quote\""));
        assertTrue(demo.contains("\"name\":\"account\""));
        assertTrue(demo.contains("\"orderAuthorized\":false"));
        assertTrue(demo.contains("\"balanceMeaning\":\"previous_end_of_day\""));
        assertTrue(demo.contains("\"source\":\"dukascopy_jforex_demo\""));

        StringWriter rejected = new StringWriter();
        ProtocolServer server = new ProtocolServer(enabledConfig(), scripted("DEMO"), rejected);
        server.handle("not-json");
        assertEquals("invalid_json", JsonLine.parse(last(rejected)).get("code"));
        server.handle("{\"v\":1,\"kind\":\"request\",\"op\":\"status\"}");
        assertEquals("missing_id", JsonLine.parse(last(rejected)).get("code"));
        server.handle("{\"v\":1,\"kind\":\"request\",\"id\":\"x\",\"op\":\"submitOrder\"}");
        assertEquals("execution_not_available", JsonLine.parse(last(rejected)).get("code"));
        server.handle("{\"v\":1,\"kind\":\"request\",\"id\":\"x\",\"op\":\"buy\"}");
        assertEquals("execution_not_available", JsonLine.parse(last(rejected)).get("code"));
        server.handle("{\"v\":1,\"kind\":\"request\",\"id\":\"x\",\"op\":\"closePosition\"}");
        assertEquals("execution_not_available", JsonLine.parse(last(rejected)).get("code"));
        server.handle("{\"v\":1,\"kind\":\"request\",\"id\":\"x\",\"op\":\"status\",\"extra\":true}");
        assertEquals("unexpected_field", JsonLine.parse(last(rejected)).get("code"));
    }

    @Test
    public void authenticationTimeoutAndDisconnectAreClassifiedForRetry() throws Exception {
        assertFalse(RetryPolicy.mayRetry("authentication_failed"));
        assertFalse(RetryPolicy.mayRetry("live_rejected"));
        assertFalse(RetryPolicy.mayRetry("account_type_unverified"));
        assertTrue(RetryPolicy.mayRetry("timeout"));
        assertTrue(RetryPolicy.mayRetry("disconnect"));
        assertTrue(RetryPolicy.mayRetry("outage"));
        assertEquals(1000L, RetryPolicy.delayMs(1));
        assertEquals(2000L, RetryPolicy.delayMs(2));
        assertEquals(4000L, RetryPolicy.delayMs(3));
        assertEquals(8000L, RetryPolicy.delayMs(6));
        String auth = run(scripted("AUTH"), enabledConfig());
        assertEquals("authentication_failed", JsonLine.parse(last(auth)).get("code"));
        String timeout = run(scripted("TIMEOUT"), enabledConfig());
        assertEquals("timeout", JsonLine.parse(last(timeout)).get("code"));
        String dropped = run(scripted("DISCONNECT"), enabledConfig());
        assertTrue(dropped.contains("\"code\":\"connected\""));
        assertTrue(dropped.contains("\"code\":\"disconnect\""));
    }

    @Test
    public void aSecondStartDoesNotOpenAnotherSession() throws Exception {
        final CountDownLatch entered = new CountDownLatch(1);
        final CountDownLatch allowStatus = new CountDownLatch(1);
        final CountDownLatch release = new CountDownLatch(1);
        final AtomicInteger opened = new AtomicInteger();
        final StringWriter writer = new StringWriter();
        ProtocolServer server = new ProtocolServer(enabledConfig(), new ProtocolServer.SessionFactory() {
            @Override
            public DemoSession open() {
                opened.incrementAndGet();
                return new DemoSession() {
                    @Override
                    public void open(DemoSession.SessionEvents events) {
                        entered.countDown();
                        try {
                            if (!allowStatus.await(5, TimeUnit.SECONDS)) {
                                events.onStatus("failed", "DEMO", Boolean.FALSE, "timeout");
                                return;
                            }
                            events.onStatus("connected", "DEMO", Boolean.FALSE, "connected");
                            if (!release.await(5, TimeUnit.SECONDS)) {
                                events.onStatus("failed", "DEMO", Boolean.FALSE, "timeout");
                            }
                        } catch (InterruptedException ex) {
                            Thread.currentThread().interrupt();
                        }
                    }

                    @Override
                    public void close() {
                    }
                };
            }
        }, writer);
        Thread first = new Thread(new Runnable() {
            @Override
            public void run() {
                server.handle(request("start-1", "start"));
            }
        });
        first.start();
        assertTrue(entered.await(5, TimeUnit.SECONDS));
        server.handle(request("start-2", "start"));
        assertTrue(writer.toString().contains("\"code\":\"session_in_progress\""));
        assertEquals(1, opened.get());
        allowStatus.countDown();
        release.countDown();
        first.join(5_000L);
        assertFalse(first.isAlive());
        assertEquals(1, opened.get());
    }

    @Test
    public void instrumentRequestReturnsStoredMetadataWithoutAnOrder() throws Exception {
        EurusdFacts defaults = EurusdFacts.readStatic();
        assertEquals("EURUSD", defaults.symbol);
        assertEquals("EUR/USD", defaults.instrumentName);
        assertEquals("EUR", defaults.primaryCurrency);
        assertEquals("USD", defaults.secondaryCurrency);
        assertEquals(0.0001d, defaults.pipValue, 0d);
        assertEquals(4, defaults.pipScale);
        assertEquals(5, defaults.tickScale);
        assertEquals(1000d, defaults.minTradeAmount, 0d);
        assertEquals(1d, defaults.tradeAmountIncrement, 0d);
        assertEquals(500_000_000d, defaults.maxTradeAmount, 0d);
        assertEquals(1d, defaults.amountPerContract, 0d);
        assertFalse(defaults.tradable);
        assertEquals("unavailable", defaults.pipCostStatus);
        assertEquals("unavailable", defaults.quoteToAccountStatus);

        StringWriter writer = new StringWriter();
        ProtocolServer server = new ProtocolServer(enabledConfig(), scripted("DEMO"), writer);
        server.handle(request("start-1", "start"));
        server.handle("{\"v\":1,\"kind\":\"request\",\"id\":\"inst\",\"op\":\"instrument\",\"symbol\":\"EURUSD\"}");
        Map<String, Object> response = JsonLine.parse(last(writer));
        assertEquals(Boolean.TRUE, response.get("ok"));
        assertEquals("instrument", response.get("code"));
        assertEquals("EURUSD", response.get("symbol"));
        assertEquals("contracts", response.get("minTradeAmountUnit"));
        assertEquals("unavailable", response.get("requiredMargin"));
        assertEquals(Boolean.FALSE, response.get("orderAuthorized"));
        server.handle("{\"v\":1,\"kind\":\"request\",\"id\":\"other\",\"op\":\"instrument\",\"symbol\":\"USDCHF\"}");
        assertEquals("unsupported_symbol", JsonLine.parse(last(writer)).get("code"));
    }

    @Test
    public void lotConversionUsesBaseUnitsAndRejectsBadAmounts() {
        AmountConversion.Result oneHundredth = AmountConversion.convertLots("0.01", 1000L, 1L, 1L);
        assertTrue(oneHundredth.ok);
        assertEquals("1000", oneHundredth.baseUnits);
        assertEquals("0.001", oneHundredth.apiAmount);
        assertFalse("0.01".equals(oneHundredth.apiAmount));
        assertFalse("0.1".equals(oneHundredth.apiAmount));

        AmountConversion.Result tenth = AmountConversion.convertLots("0.1", 1000L, 1L, 1L);
        assertEquals("10000", tenth.baseUnits);
        assertEquals("0.01", tenth.apiAmount);
        assertFalse("0.1".equals(tenth.apiAmount));
        assertFalse("1".equals(tenth.apiAmount));

        AmountConversion.Result one = AmountConversion.convertLots("1", 1000L, 1L, 1L);
        assertEquals("100000", one.baseUnits);
        assertEquals("0.1", one.apiAmount);
        assertFalse("1".equals(one.apiAmount));
        assertFalse("10".equals(one.apiAmount));

        assertEquals("below_minimum", AmountConversion.convertLots("0.001", 1000L, 1L, 1L).error);
        assertEquals("unsupported_increment", AmountConversion.convertLots("0.015", 1000L, 1000L, 1L).error);
        assertEquals("invalid_amount", AmountConversion.convertLots("0.0100001", 1000L, 1L, 1L).error);
        assertEquals("invalid_amount", AmountConversion.convertLots("NaN", 1000L, 1L, 1L).error);
        assertEquals("invalid_amount", AmountConversion.convertLots("Infinity", 1000L, 1L, 1L).error);
        assertEquals("invalid_amount", AmountConversion.convertLots("-Infinity", 1000L, 1L, 1L).error);
        assertEquals("invalid_amount", AmountConversion.convertLots("0", 1000L, 1L, 1L).error);
        assertEquals("invalid_amount", AmountConversion.convertLots("-0.01", 1000L, 1L, 1L).error);
    }

    @Test
    public void secretsAreRedactedAndNoExecutionApiExists() throws IOException {
        assertEquals("login [redacted]", Redaction.redact("login secret-value", "secret-value"));
        assertFalse(Redaction.redact("public status", "secret-value").contains("secret-value"));
        List<File> files = new ArrayList<File>();
        collect(new File("src/main/java"), files);
        assertFalse(files.isEmpty());
        StringBuilder source = new StringBuilder();
        String armed = "";
        for (File file : files) {
            String contents = new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
            if (file.getName().equals("JForexArmedSubmit.java")) {
                armed = contents;
                continue;
            }
            source.append(contents).append('\n');
        }
        String text = source.toString();
        assertFalse(text.contains(".submitOrder("));
        assertFalse(text.contains("JForexArmedSubmit"));
        assertFalse(text.contains("OrderCommand"));
        assertFalse(text.contains("setStopLossPrice("));
        assertFalse(text.contains("setTakeProfitPrice("));
        assertFalse(text.contains("closeOrders("));
        assertTrue(text.contains("execution_not_available"));
        assertFalse(text.contains("live_3"));
        assertTrue(text.contains(DemoConfig.DEMO_JNLP));
        assertEquals(1, count(text, DemoConfig.DEMO_JNLP));
        assertEquals(1, count(armed, ".submitOrder("));
        assertTrue(armed.contains("executionReachable()"));
        assertFalse(armed.contains("setStopLossPrice("));
        assertFalse(armed.contains("setTakeProfitPrice("));
        assertFalse(GuardedDemoExecution.executionReachable());
    }

    private static int count(String text, String needle) {
        int found = 0;
        int from = 0;
        while (true) {
            int at = text.indexOf(needle, from);
            if (at < 0) {
                return found;
            }
            found++;
            from = at + needle.length();
        }
    }

    private static Map<String, Object> start(RecordingFactory factory, DemoConfig config) throws Exception {
        return JsonLine.parse(last(run(factory, config)));
    }

    private static String run(RecordingFactory factory, DemoConfig config) throws Exception {
        StringWriter writer = new StringWriter();
        ProtocolServer server = new ProtocolServer(config, factory, writer);
        server.handle(request("start-1", "start"));
        return writer.toString();
    }

    private static void collect(File directory, List<File> files) {
        File[] children = directory.listFiles();
        if (children == null) {
            return;
        }
        for (File child : children) {
            if (child.isDirectory()) {
                collect(child, files);
            } else if (child.getName().endsWith(".java")) {
                files.add(child);
            }
        }
    }

    private static String request(String id, String op) {
        return "{\"v\":1,\"kind\":\"request\",\"id\":\"" + id + "\",\"op\":\"" + op + "\"}";
    }

    private static String last(Object text) {
        String[] lines = String.valueOf(text).split("\n");
        for (int i = lines.length - 1; i >= 0; i--) {
            if (lines[i].length() > 0) {
                return lines[i];
            }
        }
        return "";
    }

    private static DemoConfig enabledConfig() {
        return new DemoConfig(true, true, true, true, 15_000L, 10_000L, 1_000L, 3);
    }

    private static DemoConfig disabledConfig() {
        return new DemoConfig(false, false, false, false, 15_000L, 10_000L, 1_000L, 3);
    }

    private static RecordingFactory scripted(String type) {
        return new RecordingFactory(type);
    }

    private static final class RecordingFactory implements ProtocolServer.SessionFactory {
        private final String type;
        private int opened;

        RecordingFactory(String type) {
            this.type = type;
        }

        @Override
        public DemoSession open() {
            opened++;
            return new DemoSession() {
                @Override
                public void open(SessionEvents events) {
                    if ("AUTH".equals(type)) {
                        events.onStatus("failed", null, null, "authentication_failed");
                        return;
                    }
                    if ("TIMEOUT".equals(type)) {
                        events.onStatus("failed", null, null, "timeout");
                        return;
                    }
                    if ("DISCONNECT".equals(type)) {
                        events.onStatus("connected", "DEMO", Boolean.FALSE, "connected");
                        events.onStatus("disconnected", "DEMO", Boolean.FALSE, "disconnect");
                        return;
                    }
                    if (!AccountTypeGate.accepted(type)) {
                        events.onStatus("rejected", type, null, AccountTypeGate.rejectionCode(type));
                        return;
                    }
                    events.onAccount(AccountSnapshot.of("DEMO", Boolean.FALSE, "USD", 1000d, 1100d, 10d, 100d, NOW, NOW, 10_000L));
                    events.onInstrument(EurusdFacts.readStatic());
                    events.onQuote(QuoteCheck.evaluate("EURUSD", 1.1d, 1.1002d, NOW, NOW, 15_000L));
                    events.onStatus("connected", "DEMO", Boolean.FALSE, "connected");
                }

                @Override
                public void close() {
                }
            };
        }
    }
}
