package com.tradexa.jforexdemo;

import com.dukascopy.api.IAccount;
import com.dukascopy.api.IBar;
import com.dukascopy.api.IContext;
import com.dukascopy.api.IEngine;
import com.dukascopy.api.IMessage;
import com.dukascopy.api.IStrategy;
import com.dukascopy.api.ITick;
import com.dukascopy.api.Instrument;
import com.dukascopy.api.JFException;
import com.dukascopy.api.OfferSide;
import com.dukascopy.api.Period;
import com.dukascopy.api.feed.IBarFeedListener;
import com.dukascopy.api.system.ClientFactory;
import com.dukascopy.api.system.IClient;
import com.dukascopy.api.system.ISystemListener;
import com.dukascopy.api.system.JFAuthenticationException;

import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

/**
 * One process-local JForex client. It reads account data and EURUSD ticks.
 * It has no order submission method.
 */
public final class JforexReadOnlySession implements DemoSession {
    private final DemoConfig config;
    private final Map<String, String> env;
    private final AtomicBoolean closed = new AtomicBoolean(false);
    private final AtomicBoolean strategyStarted = new AtomicBoolean(false);
    private final AtomicReference<CountDownLatch> hold = new AtomicReference<CountDownLatch>();
    private volatile IClient client;
    private final StartupHandoff.BrokerStartGuard brokerGuard;

    public JforexReadOnlySession(DemoConfig config, Map<String, String> env, StartupHandoff.BrokerStartGuard brokerGuard) {
        this.config = config;
        this.env = env;
        this.brokerGuard = brokerGuard;
    }

    @Override
    public void open(SessionEvents events) {
        int attempt = 0;
        while (!closed.get()) {
            attempt++;
            String code = attemptOnce(events);
            if (closed.get() || !RetryPolicy.mayRetry(code) || attempt >= config.maxAttempts) {
                if (RetryPolicy.mayRetry(code) && attempt >= config.maxAttempts) {
                    events.onStatus("failed", null, null, "retries_exhausted");
                }
                return;
            }
            sleep(RetryPolicy.delayMs(attempt));
        }
    }

    @Override
    public void close() {
        closed.set(true);
        CountDownLatch waiting = hold.get();
        if (waiting != null) {
            waiting.countDown();
        }
        IClient current = client;
        if (current != null) {
            try {
                current.disconnect();
            } catch (RuntimeException ex) {
                // Shutdown must still return. The exception text is not logged.
            }
        }
    }

    private String attemptOnce(final SessionEvents events) {
        String gate = brokerGuard.allow();
        if (!"allowed".equals(gate)) {
            events.onStatus("failed", null, null, gate);
            return gate;
        }
        final CountDownLatch connected = new CountDownLatch(1);
        final CountDownLatch decided = new CountDownLatch(1);
        final CountDownLatch untilStop = new CountDownLatch(1);
        hold.set(untilStop);
        final AtomicReference<String> decision = new AtomicReference<String>("timeout");
        final String username = env.get("JFOREX_DEMO_USERNAME");
        final String password = env.get("JFOREX_DEMO_PASSWORD");
        try {
            final IClient next = ClientFactory.getDefaultInstance();
            client = next;
            next.setSystemListener(new ISystemListener() {
                @Override
                public void onStart(long processId) {
                }

                @Override
                public void onStop(long processId) {
                }

                @Override
                public void onConnect() {
                    connected.countDown();
                }

                @Override
                public void onDisconnect() {
                    if (!closed.get() && "connected".equals(decision.get())) {
                        decision.set("disconnect");
                        events.onStatus("disconnected", "DEMO", null, "disconnect");
                    }
                    decided.countDown();
                    untilStop.countDown();
                }
            });
            events.onStatus("connecting", null, null, "connecting");
            String again = brokerGuard.allow();
            if (!"allowed".equals(again)) {
                events.onStatus("failed", null, null, again);
                return again;
            }
            next.connect(DemoConfig.DEMO_JNLP, username, password);
            if (!connected.await(config.connectTimeoutMs, TimeUnit.MILLISECONDS) || !next.isConnected()) {
                events.onStatus("failed", null, null, "timeout");
                safeDisconnect(next);
                return "timeout";
            }
            if (!strategyStarted.compareAndSet(false, true)) {
                events.onStatus("failed", null, null, "repeated_connection");
                safeDisconnect(next);
                return "repeated_connection";
            }
            next.startStrategy(new ReadOnlyStrategy(events, decided, decision));
            if (!decided.await(config.connectTimeoutMs, TimeUnit.MILLISECONDS)) {
                events.onStatus("failed", null, null, "timeout");
                safeDisconnect(next);
                return "timeout";
            }
            String code = decision.get();
            if (!"connected".equals(code)) {
                safeDisconnect(next);
                strategyStarted.set(false);
                return code;
            }
            untilStop.await();
            if (closed.get()) {
                return "stopped";
            }
            strategyStarted.set(false);
            return "disconnect";
        } catch (JFAuthenticationException ex) {
            events.onFailureDetail(ex.getClass().getSimpleName(), FailureDetail.message(ex.getMessage(), username, password));
            events.onStatus("failed", null, null, "authentication_failed");
            return "authentication_failed";
        } catch (Exception ex) {
            events.onFailureDetail(ex.getClass().getSimpleName(), FailureDetail.message(ex.getMessage(), username, password));
            events.onStatus("failed", null, null, "connection_failed");
            return "connection_failed";
        }
    }

    private static void safeDisconnect(IClient current) {
        try {
            current.disconnect();
        } catch (RuntimeException ex) {
            // Ignore. No credential text is logged.
        }
    }

    private static void sleep(long delayMs) {
        try {
            Thread.sleep(delayMs);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
        }
    }

    private final class ReadOnlyStrategy implements IStrategy {
        private final SessionEvents events;
        private final CountDownLatch decided;
        private final AtomicReference<String> decision;
        private final AtomicBoolean conversionRead = new AtomicBoolean(false);
        private final UsdChfSnapshotGate usdChfGate = new UsdChfSnapshotGate();
        private volatile IContext context;
        private volatile ITick usdChfTick;
        private final AtomicBoolean barsSent = new AtomicBoolean(false);
        private final AtomicLong accountSequence = new AtomicLong(0L);
        private final AtomicLong pollSequence = new AtomicLong(0L);
        private final AtomicLong h1Callbacks = new AtomicLong(0L);
        private final AtomicLong h4Callbacks = new AtomicLong(0L);
        private final TimeframeBarRecord h1Bars = new TimeframeBarRecord();
        private final TimeframeBarRecord h4Bars = new TimeframeBarRecord();
        private final AtomicLong acceptedBars = new AtomicLong(0L);
        private final AtomicLong totalBarCallbacks = new AtomicLong(0L);
        private final AtomicLong irrelevantCallbacks = new AtomicLong(0L);
        private final AtomicLong targetPeriodCallbacks = new AtomicLong(0L);
        private final AtomicLong missingBidBars = new AtomicLong(0L);
        private final AtomicLong accountCallbacks = new AtomicLong(0L);
        private final AtomicLong accountPolls = new AtomicLong(0L);
        private volatile long lastAccountPollAt = 0L;
        private final AtomicLong eurusdTicks = new AtomicLong(0L);
        private final AtomicLong usdchfTicks = new AtomicLong(0L);
        private volatile boolean strategyStarted = false;
        private volatile long lastH1BrokerTimestamp = 0L;
        private volatile long lastH4BrokerTimestamp = 0L;
        private volatile long lastDeliveryAt = 0L;
        private volatile String lastRejection = "";
        private int barAttempts = 0;
        private final AtomicBoolean backfillAttempted = new AtomicBoolean(false);
        private volatile String h1BackfillStatus = "not_attempted";
        private volatile String h4BackfillStatus = "not_attempted";
        private final AtomicLong backfilledBars = new AtomicLong(0L);
        /** One key per instrument, period, offer side, and open. The first callback wins. */
        private final CallbackBarDedup callbackDedup = new CallbackBarDedup();

        ReadOnlyStrategy(SessionEvents events, CountDownLatch decided, AtomicReference<String> decision) {
            this.events = events;
            this.decided = decided;
            this.decision = decision;
        }

        @Override
        public void onStart(IContext context) throws JFException {
            IEngine engine = context.getEngine();
            IEngine.Type type = engine == null ? null : engine.getType();
            String typeName = type == null ? null : type.name();
            if (!AccountTypeGate.accepted(typeName)) {
                decision.set(AccountTypeGate.rejectionCode(typeName));
                events.onStatus("rejected", typeName, null, decision.get());
                decided.countDown();
                context.stop();
                return;
            }
            IAccount account = context.getAccount();
            Boolean global = account == null ? null : Boolean.valueOf(account.isGlobal());
            events.onAccount(readAccount(account, typeName, global, "login_cache", 0L));
            this.context = context;
            Set<Instrument> instruments = new HashSet<Instrument>();
            instruments.add(Instrument.EURUSD);
            instruments.add(Instrument.USDCHF);
            context.setSubscribedInstruments(instruments);
            try {
                H4FeedSubscription.subscribe(context, new IBarFeedListener() {
                    @Override
                    public void onBar(Instrument instrument, Period period, OfferSide offerSide, IBar bar) {
                        acceptCompletedBar(instrument, period, offerSide, bar, CallbackBarDedup.ORIGIN_BAR_FEED);
                    }
                });
            } catch (RuntimeException ex) {
                decision.set("bar_feed_unavailable");
                events.onStatus("rejected", typeName, global, "bar_feed_unavailable");
                decided.countDown();
                context.stop();
                return;
            }
            events.onInstrument(EurusdFacts.readStatic());
            decision.set("connected");
            strategyStarted = true;
            events.onStatus("connected", "DEMO", global, "connected");
            publishDiagnostics();
            decided.countDown();
        }

        @Override
        public void onTick(Instrument instrument, ITick tick) {
            if (tick == null) {
                return;
            }
            if (instrument == Instrument.USDCHF) {
                usdChfTick = tick;
                usdchfTicks.incrementAndGet();
                if (conversionRead.get() && context != null && usdChfGate.accept(tick.getTime())) {
                    events.onInstrument(EurusdFacts.readConnected(context, tick, true));
                }
                maybePollAccount();
                return;
            }
            if (instrument != Instrument.EURUSD) {
                return;
            }
            if (conversionRead.compareAndSet(false, true) && context != null) {
                ITick held = usdChfTick;
                if (held != null) {
                    usdChfGate.observe(held.getTime());
                }
                events.onInstrument(EurusdFacts.readConnected(context, held, true));
            }
            long eurusdCount = eurusdTicks.incrementAndGet();
            events.onQuote(QuoteCheck.evaluate(
                    "EURUSD",
                    Double.valueOf(tick.getBid()),
                    Double.valueOf(tick.getAsk()),
                    Long.valueOf(tick.getTime()),
                    System.currentTimeMillis(),
                    config.quoteMaxAgeMs));
            if (eurusdCount % 100L == 0L) {
                publishDiagnostics();
            }
            maybePollAccount();
            maybeBackfillOnce();
            sendBarsOnce();
        }

        /**
         * IHistory.getBars is not used to repair this series. A missing DEMO interval stays
         * ineligible until a fresh contiguous callback epoch accumulates.
         */
        private void maybeBackfillOnce() {
            if (!"connected".equals(decision.get()) || !backfillAttempted.compareAndSet(false, true)) {
                return;
            }
            h1BackfillStatus = "not_used_for_demo_signal_series";
            h4BackfillStatus = "not_used_for_demo_signal_series";
            publishDiagnostics();
        }

        private void maybePollAccount() {
            if (!"connected".equals(decision.get()) || context == null) {
                return;
            }
            long now = System.currentTimeMillis();
            if (lastAccountPollAt != 0L && now - lastAccountPollAt < 4_000L) {
                return;
            }
            lastAccountPollAt = now;
            IAccount current;
            try {
                current = context.getAccount();
            } catch (RuntimeException ex) {
                return;
            }
            if (current == null) {
                return;
            }
            accountPolls.incrementAndGet();
            events.onAccount(readAccount(current, "DEMO", Boolean.valueOf(current.isGlobal()), "sdk_cache_poll", pollSequence.incrementAndGet()));
        }

        private void sendBarsOnce() {
            if (barsSent.get() || context == null) {
                return;
            }
            barAttempts++;
            ClosedBarFetch.Pair pair;
            try {
                pair = ClosedBarFetch.read(context.getHistory(), System.currentTimeMillis());
            } catch (RuntimeException ex) {
                pair = new ClosedBarFetch.Pair(ClosedBarSeries.unavailable("H1"), ClosedBarSeries.unavailable("H4"));
            }
            boolean pending = pair.hourly.status.startsWith("unavailable") || pair.hourly.status.startsWith("current_bar") || pair.hourly.status.startsWith("history_")
                    || pair.fourHour.status.startsWith("unavailable") || pair.fourHour.status.startsWith("current_bar") || pair.fourHour.status.startsWith("history_");
            if (pending && barAttempts < 4) {
                return;
            }
            if (barsSent.compareAndSet(false, true)) {
                events.onBars(new LiveBars(pair));
            }
        }

        @Override
        public void onBar(Instrument instrument, Period period, IBar askBar, IBar bidBar) {
            if (period != null && (Period.ONE_HOUR.equals(period) || Period.FOUR_HOURS.equals(period))) {
                acceptCompletedBar(instrument, period, OfferSide.BID, bidBar, CallbackBarDedup.ORIGIN_ON_BAR);
                return;
            }
            totalBarCallbacks.incrementAndGet();
            irrelevantCallbacks.incrementAndGet();
        }

        /**
         * H1 is admitted only from {@code IStrategy.onBar}. H4 is admitted only from
         * {@code IBarFeedListener}. The other path is rejected without taking the dedup key,
         * so the required origin can still arrive. A second delivery of an admitted open is dropped.
         * A forming bar does not consume the key, so a later completed bar can still enter.
         */
        private void acceptCompletedBar(Instrument instrument, Period period, OfferSide offerSide, IBar bar, String origin) {
            if (!"connected".equals(decision.get())) {
                lastRejection = "strategy_not_connected";
                return;
            }
            totalBarCallbacks.incrementAndGet();
            boolean eurusdBid = instrument == Instrument.EURUSD && OfferSide.BID.equals(offerSide);
            if (eurusdBid && Period.FOUR_HOURS.equals(period) && CallbackBarDedup.ORIGIN_ON_BAR.equals(origin)) {
                long open = bar == null ? 0L : bar.getTime();
                h4Callbacks.incrementAndGet();
                h4Bars.reject("on_bar_not_strategy_origin", open, open + period.getInterval());
                lastRejection = "h4_on_bar_not_strategy_origin";
                publishDiagnostics();
                return;
            }
            if (eurusdBid && Period.ONE_HOUR.equals(period) && CallbackBarDedup.ORIGIN_BAR_FEED.equals(origin)) {
                long open = bar == null ? 0L : bar.getTime();
                h1Callbacks.incrementAndGet();
                h1Bars.reject("bar_feed_not_strategy_origin", open, open + period.getInterval());
                lastRejection = "h1_bar_feed_not_strategy_origin";
                publishDiagnostics();
                return;
            }
            boolean hourly = Period.ONE_HOUR.equals(period) && OfferSide.BID.equals(offerSide) && CallbackBarDedup.ORIGIN_ON_BAR.equals(origin);
            boolean fourHour = Period.FOUR_HOURS.equals(period) && OfferSide.BID.equals(offerSide)
                    && CallbackBarDedup.ORIGIN_BAR_FEED.equals(origin);
            String route = ClosedBarRouting.route(instrument == Instrument.EURUSD, hourly || fourHour, bar != null);
            if (ClosedBarRouting.IRRELEVANT.equals(route)) {
                irrelevantCallbacks.incrementAndGet();
                return;
            }
            targetPeriodCallbacks.incrementAndGet();
            String timeframe = hourly ? "H1" : "H4";
            TimeframeBarRecord record = hourly ? h1Bars : h4Bars;
            (hourly ? h1Callbacks : h4Callbacks).incrementAndGet();
            long open = bar == null ? 0L : bar.getTime();
            long close = open + (period == null ? 0L : period.getInterval());
            if (ClosedBarRouting.MISSING_BID.equals(route)) {
                missingBidBars.incrementAndGet();
                record.reject("bid_bar_missing", open, close);
                lastRejection = timeframe + "_bid_bar_missing";
                publishDiagnostics();
                return;
            }
            long now = System.currentTimeMillis();
            String barReason = CompletedBar.reason(
                    bar.getTime(),
                    bar.getOpen(),
                    bar.getHigh(),
                    bar.getLow(),
                    bar.getClose(),
                    bar.getVolume(),
                    period.getInterval(),
                    now);
            if (barReason.length() > 0) {
                record.reject(barReason, open, close);
                lastRejection = timeframe + "_" + barReason;
                publishDiagnostics();
                return;
            }
            if (!callbackDedup.admit("EURUSD", timeframe, "BID", bar.getTime())) {
                record.reject("duplicate_callback", open, close);
                lastRejection = timeframe + "_duplicate_callback";
                publishDiagnostics();
                return;
            }
            record.accept(open, close, now);
            if (hourly) {
                lastH1BrokerTimestamp = bar.getTime();
            } else {
                lastH4BrokerTimestamp = bar.getTime();
            }
            lastDeliveryAt = now;
            acceptedBars.incrementAndGet();
            events.onClosedBar(new ClosedBarEvent(
                    "EURUSD",
                    timeframe,
                    "BID",
                    origin,
                    bar.getTime(),
                    bar.getOpen(),
                    bar.getHigh(),
                    bar.getLow(),
                    bar.getClose(),
                    bar.getVolume(),
                    now));
            publishDiagnostics();
        }

        @Override
        public void onMessage(IMessage message) {
        }

        @Override
        public void onAccount(IAccount account) {
            if (account == null || !"connected".equals(decision.get())) {
                return;
            }
            accountCallbacks.incrementAndGet();
            events.onAccount(readAccount(account, "DEMO", Boolean.valueOf(account.isGlobal()), "account_callback", accountSequence.incrementAndGet()));
            publishDiagnostics();
        }

        private void publishDiagnostics() {
            Map<String, Object> fields = new LinkedHashMap<String, Object>();
            fields.put("strategyStarted", Boolean.valueOf(strategyStarted));
            fields.put("totalBarCallbacks", Long.valueOf(totalBarCallbacks.get()));
            fields.put("irrelevantCallbacks", Long.valueOf(irrelevantCallbacks.get()));
            fields.put("targetPeriodCallbacks", Long.valueOf(targetPeriodCallbacks.get()));
            fields.put("missingBidBars", Long.valueOf(missingBidBars.get()));
            fields.put("acceptedBars", Long.valueOf(acceptedBars.get()));
            fields.put("h1Callbacks", Long.valueOf(h1Bars.callbacks));
            fields.put("h4Callbacks", Long.valueOf(h4Bars.callbacks));
            fields.put("h1Accepted", Long.valueOf(h1Bars.accepted));
            fields.put("h4Accepted", Long.valueOf(h4Bars.accepted));
            fields.put("h1Rejected", Long.valueOf(h1Bars.rejected));
            fields.put("h4Rejected", Long.valueOf(h4Bars.rejected));
            fields.put("h1RejectionReason", h1Bars.lastRejection);
            fields.put("h4RejectionReason", h4Bars.lastRejection);
            fields.put("h1RejectionCounts", h1Bars.rejectionCounts());
            fields.put("h4RejectionCounts", h4Bars.rejectionCounts());
            fields.put("h1OpenTimestamp", Long.valueOf(h1Bars.lastOpen));
            fields.put("h1CloseTimestamp", Long.valueOf(h1Bars.lastClose));
            fields.put("h4OpenTimestamp", Long.valueOf(h4Bars.lastOpen));
            fields.put("h4CloseTimestamp", Long.valueOf(h4Bars.lastClose));
            fields.put("h1DeliveryAt", Long.valueOf(h1Bars.lastDelivery));
            fields.put("h4DeliveryAt", Long.valueOf(h4Bars.lastDelivery));
            fields.put("h1AcceptedOpen", Long.valueOf(h1Bars.lastAcceptedOpen));
            fields.put("h4AcceptedOpen", Long.valueOf(h4Bars.lastAcceptedOpen));
            fields.put("accountPolls", Long.valueOf(accountPolls.get()));
            fields.put("lastH1BrokerTimestamp", Long.valueOf(lastH1BrokerTimestamp));
            fields.put("lastH4BrokerTimestamp", Long.valueOf(lastH4BrokerTimestamp));
            fields.put("lastDeliveryAt", Long.valueOf(lastDeliveryAt));
            fields.put("lastRejection", lastRejection);
            fields.put("accountCallbacks", Long.valueOf(accountCallbacks.get()));
            fields.put("eurusdTicks", Long.valueOf(eurusdTicks.get()));
            fields.put("usdchfTicks", Long.valueOf(usdchfTicks.get()));
            fields.put("h1BackfillStatus", h1BackfillStatus);
            fields.put("h4BackfillStatus", h4BackfillStatus);
            fields.put("backfilledBars", Long.valueOf(backfilledBars.get()));
            events.onDiagnostics(fields);
        }

        @Override
        public void onStop() {
        }
    }

    private AccountSnapshot readAccount(IAccount account, String typeName, Boolean global, String observationSource, long observationSequence) {
        if (account == null) {
            return AccountSnapshot.detailed(typeName, global, null, null, null, null, null, null, null, null, null, null, null, null,
                    System.currentTimeMillis(), System.currentTimeMillis(), config.equityMaxAgeMs, observationSource, observationSequence);
        }
        String currency = null;
        try {
            if (account.getAccountCurrency() != null) {
                currency = account.getAccountCurrency().getCurrencyCode();
            }
        } catch (RuntimeException ex) {
            currency = null;
        }
        String state = null;
        try {
            if (account.getAccountState() != null) {
                state = account.getAccountState().name();
            }
        } catch (RuntimeException ex) {
            state = null;
        }
        Boolean connected = null;
        try {
            connected = Boolean.valueOf(account.isConnected());
        } catch (RuntimeException ex) {
            connected = null;
        }
        long now = System.currentTimeMillis();
        AccountSnapshot snapshot = AccountSnapshot.detailed(
                typeName,
                global,
                currency,
                finite(account.getBalance()),
                finite(account.getEquity()),
                finite(account.getUsedMargin()),
                finite(account.getLeverage()),
                finite(account.getBaseEquity()),
                finite(account.getUseOfLeverage()),
                finite(account.getCreditLine()),
                Integer.valueOf(account.getMarginCutLevel()),
                Integer.valueOf(account.getOverWeekEndLeverage()),
                state,
                connected,
                now,
                now,
                config.equityMaxAgeMs,
                observationSource,
                observationSequence);
        String rawAccountId = null;
        try {
            rawAccountId = account.getAccountId();
        } catch (RuntimeException ex) {
            rawAccountId = null;
        }
        return AccountSnapshot.withAccountId(snapshot, rawAccountId);
    }

    private static Double finite(double value) {
        if (Double.isNaN(value) || Double.isInfinite(value)) {
            return null;
        }
        return Double.valueOf(value);
    }
}
