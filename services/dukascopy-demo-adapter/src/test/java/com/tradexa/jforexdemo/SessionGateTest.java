package com.tradexa.jforexdemo;

import org.junit.Test;

import java.io.StringWriter;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** Fake sessions only. This test does not construct a JForex client. */
public class SessionGateTest {
    @Test
    public void aPendingOrConnectedSessionRejectsASecondStart() throws Exception {
        final AtomicInteger opened = new AtomicInteger();
        final AtomicInteger closed = new AtomicInteger();
        final AtomicInteger maxInFlight = new AtomicInteger();
        final CountDownLatch entered = new CountDownLatch(1);
        final CountDownLatch release = new CountDownLatch(1);
        StringWriter writer = new StringWriter();
        ProtocolServer server = server(writer, opened, closed, maxInFlight, new Body() {
            @Override
            public void open(DemoSession.SessionEvents events) {
                entered.countDown();
                await(release);
                events.onStatus("connected", "DEMO", Boolean.FALSE, "connected");
            }

            @Override
            public void close() {
                release.countDown();
            }
        }, enabled(15_000L, 3));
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
        assertEquals(1, maxInFlight.get());
        release.countDown();
        first.join(5_000L);
        assertFalse(first.isAlive());
        server.handle(request("start-3", "start"));
        assertTrue(writer.toString().contains("\"code\":\"already_connected\""));
        assertEquals(1, opened.get());
        assertEquals(0, closed.get());
    }

    @Test
    public void failureRejectionTimeoutAndStopReleaseTheSession() throws Exception {
        assertEquals(2, attempts("failed", "authentication_failed", false));
        assertEquals(2, attempts("rejected", "live_rejected", false));

        final AtomicInteger opened = new AtomicInteger();
        final AtomicInteger closed = new AtomicInteger();
        final CountDownLatch started = new CountDownLatch(1);
        final CountDownLatch hold = new CountDownLatch(1);
        final AtomicInteger suppress = new AtomicInteger();
        StringWriter writer = new StringWriter();
        ProtocolServer hung = server(writer, opened, closed, new AtomicInteger(), new Body() {
            @Override
            public void open(DemoSession.SessionEvents events) {
                started.countDown();
                await(hold);
                if (suppress.get() == 0) {
                    events.onStatus("connected", "DEMO", Boolean.FALSE, "connected");
                }
            }

            @Override
            public void close() {
                suppress.incrementAndGet();
                hold.countDown();
            }
        }, enabled(1L, 1));
        Thread blocked = new Thread(new Runnable() {
            @Override
            public void run() {
                hung.handle(request("hang", "start"));
            }
        });
        blocked.start();
        assertTrue(started.await(5, TimeUnit.SECONDS));
        blocked.join(8_000L);
        assertFalse(blocked.isAlive());
        assertEquals(1, opened.get());
        assertEquals(1, closed.get());
        assertTrue(writer.toString().contains("\"code\":\"timeout\""));
        assertFalse(writer.toString().contains("\"connection\":\"connected\""));

        final AtomicInteger stopped = new AtomicInteger();
        StringWriter stopWriter = new StringWriter();
        ProtocolServer running = server(stopWriter, new AtomicInteger(), stopped, new AtomicInteger(), new Body() {
            @Override
            public void open(DemoSession.SessionEvents events) {
                events.onStatus("connected", "DEMO", Boolean.FALSE, "connected");
            }

            @Override
            public void close() {
            }
        }, enabled(15_000L, 3));
        running.handle(request("up", "start"));
        running.handle(request("stop-1", "stop"));
        running.handle(request("stop-2", "stop"));
        assertEquals(1, stopped.get());
        assertTrue(stopWriter.toString().contains("\"connection\":\"stopped\""));
    }

    private static int attempts(final String connection, final String code, final boolean expectConnected) {
        final AtomicInteger opened = new AtomicInteger();
        final AtomicInteger closed = new AtomicInteger();
        StringWriter writer = new StringWriter();
        ProtocolServer server = server(writer, opened, closed, new AtomicInteger(), new Body() {
            @Override
            public void open(DemoSession.SessionEvents events) {
                events.onStatus(connection, "DEMO", Boolean.FALSE, code);
            }

            @Override
            public void close() {
            }
        }, enabled(15_000L, 3));
        server.handle(request("once", "start"));
        server.handle(request("again", "start"));
        assertTrue(writer.toString().contains("\"code\":\"" + code + "\""));
        assertEquals(expectConnected, writer.toString().contains("\"connection\":\"connected\""));
        assertEquals(opened.get(), closed.get());
        return opened.get();
    }

    private interface Body {
        void open(DemoSession.SessionEvents events);

        void close();
    }

    private static ProtocolServer server(
            StringWriter writer,
            final AtomicInteger opened,
            final AtomicInteger closed,
            final AtomicInteger maxInFlight,
            final Body body,
            DemoConfig config) {
        final AtomicInteger inFlight = new AtomicInteger();
        return new ProtocolServer(config, new ProtocolServer.SessionFactory() {
            @Override
            public DemoSession open() {
                opened.incrementAndGet();
                final int now = inFlight.incrementAndGet();
                maxInFlight.accumulateAndGet(now, Math::max);
                return new DemoSession() {
                    @Override
                    public void open(SessionEvents events) {
                        try {
                            body.open(events);
                        } finally {
                            inFlight.decrementAndGet();
                        }
                    }

                    @Override
                    public void close() {
                        closed.incrementAndGet();
                        body.close();
                    }
                };
            }
        }, writer);
    }

    private static DemoConfig enabled(long timeoutMs, int attempts) {
        return new DemoConfig(true, true, true, true, 15_000L, 10_000L, timeoutMs, attempts);
    }

    private static void await(CountDownLatch latch) {
        try {
            if (!latch.await(30, TimeUnit.SECONDS)) {
                throw new AssertionError("fixture wait expired");
            }
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
        }
    }

    private static String request(String id, String op) {
        return "{\"v\":1,\"kind\":\"request\",\"id\":\"" + id + "\",\"op\":\"" + op + "\"}";
    }
}
