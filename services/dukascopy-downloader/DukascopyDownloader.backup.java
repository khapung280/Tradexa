
package com.tradexa.dukascopy;

import com.dukascopy.api.*;
import com.dukascopy.api.system.ClientFactory;
import com.dukascopy.api.system.IClient;
import com.dukascopy.api.system.ISystemListener;

import java.text.SimpleDateFormat;
import java.util.Collections;
import java.util.Date;
import java.util.List;
import java.util.Calendar;
import java.util.TimeZone;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

public class DukascopyDownloader {

    private static final String JNLP_URL =
        "http://platform.dukascopy.com/demo_3/jforex_3.jnlp";

    private static final SimpleDateFormat UTC_FORMAT =
        new SimpleDateFormat("yyyy-MM-dd HH:mm:ss 'UTC'");

    static {
        UTC_FORMAT.setTimeZone(TimeZone.getTimeZone("UTC"));
    }

    public static void main(String[] args) throws Exception {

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

            public void onConnect() {
                System.out.println("Connected to Dukascopy!");
                connected.countDown();
            }

            public void onDisconnect() {
                System.out.println("Disconnected.");
            }

            public void onStart(long id) {}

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

            client.setSubscribedInstruments(
                Collections.singleton(Instrument.EURUSD)
            );

            client.startStrategy(new IStrategy() {

                public void onStart(IContext context)
                        throws JFException {

                    try {
                        // Test range: 13 November 2026, 20:59–21:59 UTC
                        Calendar utc = Calendar.getInstance(
                            TimeZone.getTimeZone("UTC")
                        );

                        utc.clear();
                        utc.set(
                            2026,
                            Calendar.NOVEMBER,
                            13,
                            21,
                            59,
                            0
                        );

                        long to = utc.getTimeInMillis();
                        long from = to - (60L * 60L * 1000L);

                        System.out.println("--------------------------------");
                        System.out.println("Requesting EUR/USD M1 history");
                        System.out.println("From: " + UTC_FORMAT.format(new Date(from)));
                        System.out.println("To:   " + UTC_FORMAT.format(new Date(to)));
                        System.out.println("--------------------------------");

                        List<IBar> bars =
                            context.getHistory().getBars(
                                Instrument.EURUSD,
                                Period.ONE_MIN,
                                OfferSide.BID,
                                from,
                                to
                            );

                        if (bars == null) {
                            System.out.println("FAIL: API returned null.");
                            return;
                        }

                        System.out.println(
                            "Returned candles: " + bars.size()
                        );

                        if (bars.isEmpty()) {
                            System.out.println(
                                "FAIL: No historical M1 candles received."
                            );
                            return;
                        }

                        System.out.println("--------------------------------");
                        System.out.println("FIRST 10 CANDLES");
                        System.out.println("--------------------------------");

                        for (int i = 0; i < Math.min(10, bars.size()); i++) {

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

                        System.out.println("--------------------------------");
                        System.out.println(
                            "PASS: Historical M1 data received!"
                        );
                        System.out.println("--------------------------------");

                    } catch (Exception e) {
                        System.out.println(
                            "FAIL: Historical data request error."
                        );
                        System.out.println("Reason: " + e.getMessage());
                        e.printStackTrace();

                    } finally {
                        finished.countDown();
                    }
                }

                public void onTick(Instrument instrument, ITick tick) {}

                public void onBar(
                    Instrument instrument,
                    Period period,
                    IBar askBar,
                    IBar bidBar
                ) {}

                public void onMessage(IMessage message) {}

                public void onAccount(IAccount account) {}

                public void onStop() {}
            });

            if (!finished.await(120, TimeUnit.SECONDS)) {
                System.out.println("FAIL: Data request timeout.");
            }

        } finally {
            client.disconnect();
        }
    }
}
