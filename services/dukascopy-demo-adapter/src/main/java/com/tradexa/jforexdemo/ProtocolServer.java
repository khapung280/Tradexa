package com.tradexa.jforexdemo;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.Reader;
import java.io.Writer;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

/**
 * JSON Lines server. The only accepted operations are start, status, account, instrument, subscribe, bars, heartbeat, and stop.
 */
public final class ProtocolServer {
    private static final String[] ALLOWED = {"start", "status", "account", "instrument", "subscribe", "bars", "heartbeat", "stop"};

    private final DemoConfig config;
    private final SessionFactory sessions;
    private final Writer out;
    private final AtomicLong eventIds = new AtomicLong(1);
    private final Object writeLock = new Object();
    private volatile String connection = "disabled";
    private volatile String accountType = null;
    private volatile Boolean global = null;
    private volatile String code = "idle";
    private volatile String failureClass = null;
    private volatile String failureMessage = null;
    private volatile AccountSnapshot account = null;
    private volatile EurusdFacts instrument = null;
    private volatile QuoteCheck quote = null;
    private volatile LiveBars bars = null;
    private final CountDownLatch barsReady = new CountDownLatch(1);
    private final Object sessionLock = new Object();
    private volatile int sessionGeneration = 0;
    private DemoSession session;

    public ProtocolServer(DemoConfig config, SessionFactory sessions, Writer out) {
        this.config = config;
        this.sessions = sessions;
        this.out = out;
        if (!config.canAttemptLogin()) {
            this.connection = "disabled";
            this.code = config.missingCode();
        }
    }

    public void serve(Reader reader) throws IOException {
        BufferedReader lines = new BufferedReader(reader);
        String line;
        while ((line = lines.readLine()) != null) {
            handle(line);
            if ("stopped".equals(connection)) {
                return;
            }
        }
    }

    public void handle(String line) {
        Map<String, Object> message;
        try {
            message = JsonLine.parse(line);
        } catch (JsonLine.ParseException ex) {
            send(response(null, false, "invalid_json", connection));
            return;
        }
        if (!Long.valueOf(1L).equals(asLong(message.get("v"))) || !"request".equals(message.get("kind"))) {
            send(response(asString(message.get("id")), false, "invalid_message", connection));
            return;
        }
        if (message.size() > expectedSize(asString(message.get("op")))) {
            send(response(asString(message.get("id")), false, "unexpected_field", connection));
            return;
        }
        String id = asString(message.get("id"));
        String op = asString(message.get("op"));
        if (id == null || id.length() == 0) {
            send(response(null, false, "missing_id", connection));
            return;
        }
        if (!allowed(op)) {
            send(response(id, false, execution(op) ? "execution_not_available" : "unsupported_operation", connection));
            return;
        }
        if ("start".equals(op)) {
            start(id);
        } else if ("status".equals(op)) {
            send(response(id, true, code, connection));
        } else if ("account".equals(op)) {
            send(account == null
                    ? response(id, false, "account_unavailable", connection)
                    : accountResponse(id));
        } else if ("instrument".equals(op)) {
            instrument(id, asString(message.get("symbol")));
        } else if ("subscribe".equals(op)) {
            subscribe(id, asString(message.get("symbol")));
        } else if ("bars".equals(op)) {
            bars(id);
        } else if ("heartbeat".equals(op)) {
            emitHeartbeat();
            send(response(id, true, "heartbeat", connection));
        } else if ("stop".equals(op)) {
            stop();
            send(response(id, true, "stopped", "stopped"));
        }
    }

    public void emitHeartbeat() {
        Map<String, Object> event = baseEvent("heartbeat");
        event.put("sentAt", Long.valueOf(System.currentTimeMillis()));
        send(event);
    }

    private void start(String id) {
        if (!config.canAttemptLogin()) {
            connection = "disabled";
            code = config.missingCode();
            send(response(id, false, code, connection));
            return;
        }
        final CountDownLatch opened = new CountDownLatch(1);
        final DemoSession active;
        final int generation;
        synchronized (sessionLock) {
            if (session != null) {
                boolean connectedNow = "connected".equals(connection);
                send(response(id, connectedNow, connectedNow ? "already_connected" : "session_in_progress", connection));
                return;
            }
            connection = "connecting";
            code = "connecting";
            send(statusEvent());
            generation = ++sessionGeneration;
            session = sessions.open();
            active = session;
        }
        Thread worker = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                active.open(new DemoSession.SessionEvents() {
            @Override
            public void onFailureDetail(String exceptionClass, String sanitizedMessage) {
                if (generation != sessionGeneration) {
                    return;
                }
                noteFailure(exceptionClass, sanitizedMessage);
            }

            public void onStatus(String nextConnection, String nextType, Boolean nextGlobal, String nextCode) {
                if (generation != sessionGeneration) {
                    return;
                }
                if ("connecting".equals(nextConnection) || "connected".equals(nextConnection)) {
                    clearFailure();
                }
                connection = nextConnection;
                accountType = nextType;
                global = nextGlobal;
                code = nextCode;
                send(statusEvent());
            }

            @Override
            public void onQuote(QuoteCheck next) {
                if (generation != sessionGeneration) {
                    return;
                }
                quote = next;
                Map<String, Object> event = baseEvent("quote");
                event.put("symbol", next.symbol);
                event.put("bid", next.bid);
                event.put("ask", next.ask);
                event.put("timestamp", next.timestamp);
                event.put("ageMs", next.ageMs);
                event.put("connection", connection);
                event.put("source", DemoConfig.SOURCE);
                event.put("fresh", Boolean.valueOf(next.fresh));
                event.put("reason", next.reason);
                send(event);
            }

            @Override
            public void onAccount(AccountSnapshot next) {
                if (generation != sessionGeneration) {
                    return;
                }
                account = next;
                global = next.global;
                accountType = next.accountType;
                send(accountEvent(next));
            }

            @Override
            public void onInstrument(EurusdFacts next) {
                if (generation != sessionGeneration) {
                    return;
                }
                instrument = next;
                send(instrumentEvent(next));
            }

            @Override
            public void onBars(LiveBars next) {
                if (generation != sessionGeneration) {
                    return;
                }
                bars = next;
                barsReady.countDown();
            }

            @Override
            public void onClosedBar(ClosedBarEvent next) {
                if (generation != sessionGeneration || next == null) {
                    return;
                }
                Map<String, Object> event = baseEvent("closed_bar");
                event.put("instrument", next.instrument);
                event.put("timeframe", next.timeframe);
                event.put("offerSide", next.offerSide);
                event.put("origin", next.origin);
                event.put("timeMs", Long.valueOf(next.timeMs));
                event.put("open", Double.valueOf(next.open));
                event.put("high", Double.valueOf(next.high));
                event.put("low", Double.valueOf(next.low));
                event.put("close", Double.valueOf(next.close));
                event.put("volume", Double.valueOf(next.volume));
                event.put("receivedAt", Long.valueOf(next.receivedAtMs));
                event.put("brokerSigned", Boolean.FALSE);
                send(event);
            }

            @Override
            public void onDiagnostics(Map<String, Object> fields) {
                if (generation != sessionGeneration || fields == null) {
                    return;
                }
                Map<String, Object> event = baseEvent("diagnostics");
                event.putAll(fields);
                send(event);
            }
                });
                } finally {
                    opened.countDown();
                }
            }
        });
        worker.setDaemon(true);
        worker.start();
        boolean finished;
        try {
            finished = opened.await(config.connectTimeoutMs * config.maxAttempts + 5_000L, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            finished = false;
        }
        DemoSession finishedSession = null;
        synchronized (sessionLock) {
            if (generation == sessionGeneration && !"connected".equals(connection)) {
                sessionGeneration++;
                finishedSession = session;
                if (!finished || "connecting".equals(connection)) {
                    connection = "failed";
                    code = "timeout";
                }
            }
        }
        if (finishedSession != null) {
            finishedSession.close();
            synchronized (sessionLock) {
                if (session == finishedSession) {
                    session = null;
                }
            }
        }
        Map<String, Object> reply = response(id, "connected".equals(connection), code, connection);
        attachFailure(reply);
        send(reply);
    }

    private void instrument(String id, String symbol) {
        if (!"EURUSD".equals(symbol)) {
            send(response(id, false, "unsupported_symbol", connection));
            return;
        }
        if (!"connected".equals(connection)) {
            send(response(id, false, "not_connected", connection));
            return;
        }
        if (instrument == null) {
            send(response(id, false, "instrument_unavailable", connection));
            return;
        }
        send(instrumentResponse(id));
    }

    private void bars(String id) {
        if (!"connected".equals(connection)) {
            send(response(id, false, "not_connected", connection));
            return;
        }
        try {
            barsReady.await(40_000L, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
        }
        LiveBars current = bars;
        if (current == null) {
            send(response(id, false, "bars_unavailable", connection));
            return;
        }
        Map<String, Object> message = response(id, true, "bars", connection);
        message.put("report", "bars");
        message.put("sourceLabel", current.sourceLabel);
        message.put("h1Status", current.h1Status);
        message.put("h1Count", Integer.valueOf(current.h1Count));
        message.put("h1Candles", current.h1Candles);
        message.put("h4Status", current.h4Status);
        message.put("h4Count", Integer.valueOf(current.h4Count));
        message.put("h4Candles", current.h4Candles);
        send(message);
    }

    private void subscribe(String id, String symbol) {
        if (!"EURUSD".equals(symbol)) {
            send(response(id, false, "subscription_failed", connection));
            return;
        }
        if (!"connected".equals(connection)) {
            send(response(id, false, "not_connected", connection));
            return;
        }
        send(response(id, true, "subscribed", connection));
    }

    private void stop() {
        DemoSession active;
        synchronized (sessionLock) {
            sessionGeneration++;
            connection = "stopped";
            code = "stopped";
            active = session;
            session = null;
        }
        if (active != null) {
            active.close();
        }
        send(statusEvent());
    }

    private Map<String, Object> statusEvent() {
        Map<String, Object> event = baseEvent("status");
        event.put("connection", connection);
        event.put("accountType", accountType);
        event.put("global", global);
        event.put("code", code);
        attachFailure(event);
        return event;
    }

    private void noteFailure(String exceptionClass, String sanitizedMessage) {
        failureClass = FailureDetail.className(exceptionClass);
        failureMessage = FailureDetail.message(sanitizedMessage, null, null);
    }

    private void clearFailure() {
        failureClass = null;
        failureMessage = null;
    }

    private void attachFailure(Map<String, Object> message) {
        if (failureClass != null) {
            message.put("exceptionClass", failureClass);
        }
        if (failureMessage != null) {
            message.put("exceptionMessage", failureMessage);
        }
    }

    private Map<String, Object> accountEvent(AccountSnapshot snapshot) {
        Map<String, Object> event = baseEvent("account");
        fillAccount(event, snapshot);
        return event;
    }

    private Map<String, Object> instrumentEvent(EurusdFacts facts) {
        Map<String, Object> event = baseEvent("instrument");
        fillInstrument(event, facts);
        return event;
    }

    private Map<String, Object> instrumentResponse(String id) {
        Map<String, Object> message = response(id, true, "instrument", connection);
        fillInstrument(message, instrument);
        return message;
    }

    private static void fillInstrument(Map<String, Object> message, EurusdFacts facts) {
        message.put("report", "instrument");
        message.put("symbol", facts.symbol);
        message.put("instrumentName", facts.instrumentName);
        message.put("tradable", Boolean.valueOf(facts.tradable));
        message.put("primaryCurrency", facts.primaryCurrency);
        message.put("secondaryCurrency", facts.secondaryCurrency);
        message.put("pipValue", Double.valueOf(facts.pipValue));
        message.put("pipScale", Integer.valueOf(facts.pipScale));
        message.put("tickScale", Integer.valueOf(facts.tickScale));
        message.put("minTradeAmount", Double.valueOf(facts.minTradeAmount));
        message.put("minTradeAmountUnit", "contracts");
        message.put("tradeAmountIncrement", Double.valueOf(facts.tradeAmountIncrement));
        message.put("maxTradeAmount", Double.valueOf(facts.maxTradeAmount));
        message.put("amountPerContract", Double.valueOf(facts.amountPerContract));
        message.put("leverageUse", Double.valueOf(facts.leverageUse));
        message.put("leverageUseUnit", "undocumented");
        message.put("requiredMargin", "unavailable");
        message.put("pipCost", facts.pipCost);
        message.put("pipCostCurrency", facts.pipCostCurrency);
        message.put("pipCostStatus", facts.pipCostStatus);
        message.put("quoteToAccountRate", facts.quoteToAccountRate);
        message.put("quoteToAccountBid", facts.quoteToAccountBid);
        message.put("quoteToAccountAsk", facts.quoteToAccountAsk);
        message.put("quoteToAccountStatus", facts.quoteToAccountStatus);
        message.put("quoteToAccountSide", facts.quoteToAccountSide);
        message.put("usdChfBid", facts.usdChfBid);
        message.put("usdChfAsk", facts.usdChfAsk);
        message.put("usdChfTimestamp", facts.usdChfTimestamp);
        message.put("exposureStatus", facts.exposureStatus);
        message.put("filledOrderCount", facts.filledOrderCount);
        message.put("pendingOrderCount", facts.pendingOrderCount);
        message.put("filledApiAmount", facts.filledApiAmount);
        message.put("requiredMarginStatus", "unknown");
        message.put("observedAfterTick", Boolean.valueOf(facts.observedAfterTick));
        message.put("orderAuthorized", Boolean.FALSE);
        message.put("source", DemoConfig.SOURCE);
    }

    private Map<String, Object> accountResponse(String id) {
        Map<String, Object> message = response(id, true, "account", connection);
        fillAccount(message, account);
        return message;
    }

    private static void fillAccount(Map<String, Object> message, AccountSnapshot snapshot) {
        message.put("accountType", snapshot.accountType);
        message.put("global", snapshot.global);
        message.put("currency", snapshot.currency);
        message.put("balance", snapshot.balance);
        message.put("balanceMeaning", "previous_end_of_day");
        message.put("equity", snapshot.equity);
        message.put("usedMargin", snapshot.usedMargin);
        message.put("leverage", snapshot.leverage);
        message.put("baseEquity", snapshot.baseEquity);
        message.put("baseEquityMeaning", "equity_without_open_profit_loss");
        message.put("useOfLeverage", snapshot.useOfLeverage);
        message.put("creditLine", snapshot.creditLine);
        message.put("creditLineMeaning", "available_credit");
        message.put("marginCutLevel", snapshot.marginCutLevel);
        message.put("overWeekEndLeverage", snapshot.overWeekEndLeverage);
        message.put("accountState", snapshot.accountState);
        message.put("connected", snapshot.connected);
        message.put("observedAt", Long.valueOf(snapshot.observedAt));
        message.put("fresh", Boolean.valueOf(snapshot.fresh));
        message.put("equityStatus", snapshot.equityStatus);
        message.put("accountIdStatus", snapshot.accountIdStatus);
        message.put("accountIdFingerprint", snapshot.accountIdFingerprint);
        message.put("observationSource", snapshot.observationSource);
        message.put("observationSequence", Long.valueOf(snapshot.observationSequence));
        message.put("orderAuthorized", Boolean.FALSE);
    }

    private Map<String, Object> baseEvent(String name) {
        Map<String, Object> event = new LinkedHashMap<String, Object>();
        event.put("v", Long.valueOf(1L));
        event.put("kind", "event");
        event.put("eventId", "e" + eventIds.getAndIncrement());
        event.put("name", name);
        return event;
    }

    private static Map<String, Object> response(String id, boolean ok, String code, String connection) {
        Map<String, Object> message = new LinkedHashMap<String, Object>();
        message.put("v", Long.valueOf(1L));
        message.put("kind", "response");
        message.put("id", id);
        message.put("ok", Boolean.valueOf(ok));
        message.put("code", code);
        message.put("connection", connection);
        return message;
    }

    private void send(Map<String, Object> message) {
        synchronized (writeLock) {
            try {
                out.write(JsonLine.stringify(message));
                out.write("\n");
                out.flush();
            } catch (IOException ex) {
                throw new IllegalStateException("protocol write failed");
            }
        }
    }

    private static boolean allowed(String op) {
        if (op == null) {
            return false;
        }
        for (String candidate : ALLOWED) {
            if (candidate.equals(op)) {
                return true;
            }
        }
        return false;
    }

    private static boolean execution(String op) {
        if (op == null) {
            return false;
        }
        return op.equals("submitOrder")
                || op.equals("buy")
                || op.equals("sell")
                || op.equals("close")
                || op.equals("cancel")
                || op.equals("modify")
                || op.equals("openPosition")
                || op.equals("closePosition");
    }

    private static int expectedSize(String op) {
        if ("subscribe".equals(op) || "instrument".equals(op)) {
            return 5;
        }
        return 4;
    }

    private static String asString(Object value) {
        return value instanceof String ? (String) value : null;
    }

    private static Long asLong(Object value) {
        if (value instanceof Long) {
            return (Long) value;
        }
        if (value instanceof Integer) {
            return Long.valueOf(((Integer) value).longValue());
        }
        return null;
    }

    public interface SessionFactory {
        DemoSession open();
    }

    public static Map<String, String> emptyEnv() {
        return Collections.emptyMap();
    }
}
