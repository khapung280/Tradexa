
package com.tradexa.dukascopy;

import com.dukascopy.api.*;
import com.dukascopy.api.system.ClientFactory;
import com.dukascopy.api.system.IClient;
import com.dukascopy.api.system.ISystemListener;

import java.text.SimpleDateFormat;
import java.util.Collections;
import java.util.Date;
import java.util.List;
import java.util.TimeZone;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

public class DukascopyDownloader {

    private static final String JNLP_URL =
        "http://platform.dukascopy.com/demo_3/jforex_3.jnlp";

    private static final Instrument INSTRUMENT = Instrument.EURUSD;
    private static final Period PERIOD = Period.ONE_MIN;
    private static final int EXPECTED_CANDLES = 60;

    private static final SimpleDateFormat UTC_FORMAT =
        new SimpleDateFormat("yyyy-MM-dd HH:mm:ss 'UTC'");

    static {
        UTC_FORMAT.setTimeZone(TimeZone.getTimeZone("UTC"));
    }

    public static void main(String[] args) throws Exception {
        StandaloneBrokerLaunch.refuse();

        String username = System.getenv("JFOREX_USERNAME");
        String password = System.getenv("JFOREX_PASSWORD");

        if (username == null || username.trim().isEmpty()
                || password == null || password.isEmpty()) {
            System.out.println("FAIL: Credentials not found.");
            return;
        }

        CountDownLatch connected = new CountDownLatch(1);
        CountDownLatch finished = new CountDownLatch(1);

        IClient client = ClientFactory.getDefaultInstance();

        client.setSystemListener(new ISystemListener() {

            @Override
            public void onConnect() {
                System.out.println("Connected to Dukascopy!");
                connected.countDown();
            }

            @Override
            public void onDisconnect() {
                System.out.println("Disconnected.");
            }

            @Override
            public void onStart(long id) {}

            @Override
            public void onStop(long id) {}
        });

        try {
            System.out.println("Connecting to Dukascopy Demo...");

            client.connect(JNLP_URL, username, password);

            if (!connected.await(90, TimeUnit.SECONDS)
                    || !client.isConnected()) {
                System.out.println("FAIL: Connection timeout.");
                return;
            }

            System.out.println("PASS: Demo account connection successful!");

            client.startStrategy(new HistoricalDataStrategy(finished));

            if (!finished.await(180, TimeUnit.SECONDS)) {
                System.out.println("FAIL: Historical data timeout.");
            }

        } catch (Exception e) {
            System.out.println("FAIL: " + e.getMessage());
            e.printStackTrace();

        } finally {
            client.disconnect();
        }
    }

    private static class HistoricalDataStrategy implements IStrategy {

        private final CountDownLatch finished;

        HistoricalDataStrategy(CountDownLatch finished) {
            this.finished = finished;
        }

        @Override
        public void onStart(IContext context) throws JFException {

            try {
                System.out.println("\n==================================");
                System.out.println("DUKASCOPY M1 HISTORICAL DATA TEST");
                System.out.println("==================================");

                System.out.println("\nSubscribing to EUR/USD...");

                context.setSubscribedInstruments(
                    Collections.singleton(INSTRUMENT), true
                );

                IHistory history = context.getHistory();

                System.out.println(
                    "\nChecking latest available EUR/USD tick..."
                );

                ITick lastTick = history.getLastTick(INSTRUMENT);

                if (lastTick == null) {
                    System.out.println("FAIL: No latest tick received.");
                    return;
                }

                long lastTickTime = lastTick.getTime();

                System.out.println("PASS: Latest tick found.");
                System.out.println(
                    "Tick time: " + UTC_FORMAT.format(new Date(lastTickTime))
                );
                System.out.println("Bid: " + lastTick.getBid());
                System.out.println("Ask: " + lastTick.getAsk());

                // Find the current M1 candle.
                long currentBarStart = history.getBarStart(
                    PERIOD, lastTickTime
                );

                // Use the previous completed M1 candle.
                long to = history.getPreviousBarStart(
                    PERIOD, currentBarStart
                );

                System.out.println("\n==================================");
                System.out.println("REQUESTING HISTORICAL DATA");
                System.out.println("==================================");

                System.out.println("Instrument: EUR/USD");
                System.out.println("Timeframe: M1");
                System.out.println("Expected candles: " + EXPECTED_CANDLES);
                System.out.println(
                    "Latest completed candle: "
                    + UTC_FORMAT.format(new Date(to))
                );

                System.out.println(
                    "\nLoading historical candles from server..."
                );

                // Request 60 candles, including the candle at time 'to'.
                List<IBar> bars = history.getBars(
                    INSTRUMENT,
                    PERIOD,
                    OfferSide.BID,
                    Filter.NO_FILTER,
                    EXPECTED_CANDLES,
                    to,
                    0
                );

                if (bars == null || bars.isEmpty()) {
                    System.out.println(
                        "FAIL: No historical candles returned."
                    );
                    return;
                }

                System.out.println("\n========== CANDLE DATA ==========");
                System.out.println("Returned candles: " + bars.size());

                int displayCount = Math.min(10, bars.size());

                System.out.println("\nFIRST " + displayCount + " CANDLES");

                for (int i = 0; i < displayCount; i++) {

                    IBar bar = bars.get(i);

                    System.out.println(
                        UTC_FORMAT.format(new Date(bar.getTime()))
                        + " | Open: " + bar.getOpen()
                        + " | High: " + bar.getHigh()
                        + " | Low: " + bar.getLow()
                        + " | Close: " + bar.getClose()
                        + " | Volume: " + bar.getVolume()
                    );
                }

                IBar lastBar = bars.get(bars.size() - 1);

                System.out.println("\nLast returned candle:");
                System.out.println(
                    UTC_FORMAT.format(new Date(lastBar.getTime()))
                );

                System.out.println("\n==================================");

                if (bars.size() == EXPECTED_CANDLES) {
                    System.out.println(
                        "PASS: Exactly 60 M1 candles received!"
                    );
                } else {
                    System.out.println(
                        "FAIL: Expected " + EXPECTED_CANDLES
                        + " candles, received " + bars.size()
                    );
                }

                System.out.println("==================================");

            } catch (Exception e) {
                System.out.println(
                    "\nFAIL: Historical data test failed."
                );
                System.out.println("Reason: " + e.getMessage());
                e.printStackTrace();

            } finally {
                finished.countDown();
            }
        }

        @Override
        public void onTick(Instrument instrument, ITick tick) {}

        @Override
        public void onBar(
            Instrument instrument,
            Period period,
            IBar askBar,
            IBar bidBar
        ) {}

        @Override
        public void onMessage(IMessage message) {}

        @Override
        public void onAccount(IAccount account) {}

        @Override
        public void onStop() {}
    }
}
