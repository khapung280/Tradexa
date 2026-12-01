package com.tradexa.jforexdemo;

import com.dukascopy.api.IBar;
import com.dukascopy.api.IHistory;
import com.dukascopy.api.ITick;
import com.dukascopy.api.JFException;
import com.dukascopy.api.OfferSide;
import com.dukascopy.api.Period;
import org.junit.Test;

import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/**
 * Offline reconnect-backfill checks against a scripted IHistory.
 * No broker, no network, no ClientFactory. The fake records which IHistory
 * methods supplied every boundary, so timestamp arithmetic cannot pass unnoticed.
 */
public class ClosedBarBackfillTest {
    private static final long HOUR = 3_600_000L;
    private static final long FOUR_HOURS = 14_400_000L;
    /** Monday 2026-11-23 00:00:00 UTC. */
    private static final long MONDAY = 1_795_392_000_000L;
    /** Friday 2026-11-20 00:00:00 UTC. */
    private static final long FRIDAY = MONDAY - 3L * 86_400_000L;
    /** Sunday 2026-11-22 00:00:00 UTC. */
    private static final long SUNDAY = MONDAY - 86_400_000L;

    @Test
    public void reportsNoGapWhenTheNextBarStartIsStillForming() {
        Fake fake = new Fake(MONDAY + 10 * HOUR + 900_000L, new ArrayList<IBar>());
        ClosedBarBackfill.Result result = ClosedBarBackfill.read(fake.history(), Period.ONE_HOUR, "H1", MONDAY + 9 * HOUR, MONDAY + 10 * HOUR + 900_000L);
        assertEquals("no_gap", result.status);
        assertEquals(0, result.bars.size());
        assertEquals(1, fake.calls("getBarStart"));
        assertEquals(1, fake.calls("getNextBarStart"));
        assertEquals(1, fake.calls("getPreviousBarStart"));
        assertEquals(0, fake.calls("getBars"));
    }

    @Test
    public void backfillsTheWholeMissingIntervalThroughTheHistoryApi() {
        long now = MONDAY + 11 * HOUR + 900_000L;
        Fake fake = new Fake(now, Arrays.asList(
                bar(MONDAY + 8 * HOUR),
                bar(MONDAY + 9 * HOUR),
                bar(MONDAY + 10 * HOUR)));
        ClosedBarBackfill.Result result = ClosedBarBackfill.read(fake.history(), Period.ONE_HOUR, "H1", MONDAY + 7 * HOUR, now);
        assertEquals("backfilled", result.status);
        assertEquals(3, result.bars.size());
        assertEquals(MONDAY + 8 * HOUR, result.firstMissingOpenMs);
        assertEquals(MONDAY + 10 * HOUR, result.lastClosedOpenMs);
        assertEquals(MONDAY + 8 * HOUR, result.bars.get(0).timeMs);
        assertEquals(MONDAY + 10 * HOUR, result.bars.get(2).timeMs);
        assertEquals(MONDAY + 8 * HOUR, fake.barsFrom);
        assertEquals(MONDAY + 10 * HOUR, fake.barsTo);
        assertEquals(OfferSide.BID, fake.barsSide);
    }

    @Test
    public void rejectsAPersistedTimestampThatIsNotABarStart() {
        Fake fake = new Fake(MONDAY + 11 * HOUR, new ArrayList<IBar>());
        ClosedBarBackfill.Result result = ClosedBarBackfill.read(fake.history(), Period.ONE_HOUR, "H1", MONDAY + 7 * HOUR + 1_000L, MONDAY + 11 * HOUR);
        assertEquals("misaligned_last_accepted", result.status);
        assertEquals(0, result.bars.size());
        assertEquals(0, fake.calls("getBars"));
        // An hour boundary is not a four-hour boundary. The H4 alignment also comes from the API.
        Fake fourHour = new Fake(MONDAY + 13 * HOUR, new ArrayList<IBar>());
        ClosedBarBackfill.Result h4 = ClosedBarBackfill.read(fourHour.history(), Period.FOUR_HOURS, "H4", MONDAY + 9 * HOUR, MONDAY + 13 * HOUR);
        assertEquals("misaligned_last_accepted", h4.status);
        assertEquals(0, fourHour.calls("getBars"));
    }

    @Test
    public void anEmptyBrokerResponseFailsClosedAndPreservesTheGap() {
        long now = MONDAY + 11 * HOUR;
        Fake empty = new Fake(now, new ArrayList<IBar>());
        ClosedBarBackfill.Result result = ClosedBarBackfill.read(empty.history(), Period.ONE_HOUR, "H1", MONDAY + 7 * HOUR, now);
        assertEquals("backfill_empty_response", result.status);
        assertEquals(0, result.bars.size());
        assertEquals(MONDAY + 8 * HOUR, result.firstMissingOpenMs);
        assertEquals(MONDAY + 10 * HOUR, result.lastClosedOpenMs);
        // A chunk of only flat zero-volume bars is still an empty backfill, not progress.
        Fake flats = new Fake(now, Arrays.asList(
                flatBar(MONDAY + 8 * HOUR),
                flatBar(MONDAY + 9 * HOUR),
                flatBar(MONDAY + 10 * HOUR)));
        assertEquals("backfill_empty_response", ClosedBarBackfill.read(flats.history(), Period.ONE_HOUR, "H1", MONDAY + 7 * HOUR, now).status);
    }

    @Test
    public void aWeekdayHoleRejectsTheWholeChunk() {
        long now = MONDAY + 11 * HOUR;
        Fake missingMiddle = new Fake(now, Arrays.asList(bar(MONDAY + 8 * HOUR), bar(MONDAY + 10 * HOUR)));
        ClosedBarBackfill.Result middle = ClosedBarBackfill.read(missingMiddle.history(), Period.ONE_HOUR, "H1", MONDAY + 7 * HOUR, now);
        assertEquals("backfill_incomplete_coverage", middle.status);
        assertEquals(0, middle.bars.size());
        Fake missingTail = new Fake(now, Arrays.asList(bar(MONDAY + 8 * HOUR), bar(MONDAY + 9 * HOUR)));
        ClosedBarBackfill.Result tail = ClosedBarBackfill.read(missingTail.history(), Period.ONE_HOUR, "H1", MONDAY + 7 * HOUR, now);
        assertEquals("backfill_incomplete_coverage", tail.status);
        assertEquals(0, tail.bars.size());
        Fake missingHead = new Fake(now, Arrays.asList(bar(MONDAY + 9 * HOUR), bar(MONDAY + 10 * HOUR)));
        assertEquals("backfill_incomplete_coverage", ClosedBarBackfill.read(missingHead.history(), Period.ONE_HOUR, "H1", MONDAY + 7 * HOUR, now).status);
    }

    @Test
    public void duplicateAndOutOfOrderBarsAreRejected() {
        long now = MONDAY + 11 * HOUR;
        Fake duplicate = new Fake(now, Arrays.asList(bar(MONDAY + 8 * HOUR), bar(MONDAY + 8 * HOUR), bar(MONDAY + 10 * HOUR)));
        assertEquals("backfill_duplicate", ClosedBarBackfill.read(duplicate.history(), Period.ONE_HOUR, "H1", MONDAY + 7 * HOUR, now).status);
        Fake reversed = new Fake(now, Arrays.asList(bar(MONDAY + 8 * HOUR), bar(MONDAY + 9 * HOUR), bar(MONDAY + 8 * HOUR)));
        assertEquals("backfill_out_of_order", ClosedBarBackfill.read(reversed.history(), Period.ONE_HOUR, "H1", MONDAY + 7 * HOUR, now).status);
    }

    @Test
    public void aFormingOrInvalidBarRejectsTheChunk() {
        // The 10:00 bar has not closed at 10:59, so the chunk fails even though the
        // scripted lastClosed claims it. A callback or history row is not completion evidence.
        long now = MONDAY + 10 * HOUR + 59 * 60_000L;
        Fake forming = new Fake(MONDAY + 11 * HOUR + 60_000L, Arrays.asList(bar(MONDAY + 8 * HOUR), bar(MONDAY + 9 * HOUR), bar(MONDAY + 10 * HOUR)));
        assertEquals("backfill_invalid:forming_bar", ClosedBarBackfill.read(forming.history(), Period.ONE_HOUR, "H1", MONDAY + 7 * HOUR, now).status);
        long later = MONDAY + 11 * HOUR;
        Fake broken = new Fake(later, Arrays.asList(bar(MONDAY + 8 * HOUR), badBar(MONDAY + 9 * HOUR), bar(MONDAY + 10 * HOUR)));
        assertEquals("backfill_invalid:invalid_ohlc", ClosedBarBackfill.read(broken.history(), Period.ONE_HOUR, "H1", MONDAY + 7 * HOUR, later).status);
    }

    @Test
    public void theWeekendClosureIsContinuousAndFlatClosureBarsAreSkipped() {
        long now = SUNDAY + 24 * HOUR + 30 * 60_000L;
        Fake fake = new Fake(now, Arrays.asList(
                bar(FRIDAY + 21 * HOUR),
                flatBar(SUNDAY + 10 * HOUR),
                bar(SUNDAY + 22 * HOUR),
                bar(SUNDAY + 23 * HOUR)));
        ClosedBarBackfill.Result result = ClosedBarBackfill.read(fake.history(), Period.ONE_HOUR, "H1", FRIDAY + 20 * HOUR, now);
        assertEquals("backfilled", result.status);
        assertEquals(3, result.bars.size());
        assertEquals(FRIDAY + 21 * HOUR, result.bars.get(0).timeMs);
        assertEquals(SUNDAY + 22 * HOUR, result.bars.get(1).timeMs);
        assertEquals(SUNDAY + 23 * HOUR, result.bars.get(2).timeMs);
    }

    @Test
    public void aHistoryExceptionFailsClosed() {
        Fake fake = new Fake(MONDAY + 11 * HOUR, new ArrayList<IBar>());
        fake.throwOnGetBars = true;
        ClosedBarBackfill.Result result = ClosedBarBackfill.read(fake.history(), Period.ONE_HOUR, "H1", MONDAY + 7 * HOUR, MONDAY + 11 * HOUR);
        assertEquals("history_JFException", result.status);
        assertEquals(0, result.bars.size());
    }

    @Test
    public void fourHourBoundariesAndIntervalComeFromThePeriod() {
        long now = MONDAY + 17 * HOUR;
        Fake fake = new Fake(now, Arrays.asList(bar4(MONDAY + 8 * HOUR), bar4(MONDAY + 12 * HOUR)));
        ClosedBarBackfill.Result result = ClosedBarBackfill.read(fake.history(), Period.FOUR_HOURS, "H4", MONDAY + 4 * HOUR, now);
        assertEquals("backfilled", result.status);
        assertEquals(2, result.bars.size());
        assertEquals(MONDAY + 8 * HOUR, fake.barsFrom);
        assertEquals(MONDAY + 12 * HOUR, fake.barsTo);
    }

    @Test
    public void missingAnchorAndMissingHistoryFailClosed() {
        Fake fake = new Fake(MONDAY + 11 * HOUR, new ArrayList<IBar>());
        assertEquals("no_last_accepted", ClosedBarBackfill.read(fake.history(), Period.ONE_HOUR, "H1", 0L, MONDAY + 11 * HOUR).status);
        assertEquals("unavailable", ClosedBarBackfill.read(null, Period.ONE_HOUR, "H1", MONDAY + 7 * HOUR, MONDAY + 11 * HOUR).status);
        Fake noTick = new Fake(0L, new ArrayList<IBar>());
        assertEquals("current_bar_unavailable", ClosedBarBackfill.read(noTick.history(), Period.ONE_HOUR, "H1", MONDAY + 7 * HOUR, MONDAY + 11 * HOUR).status);
    }

    private static IBar bar(long timeMs) {
        return new FixedBar(timeMs, 1.093, 1.0945, 1.0925, 1.094, 1200d);
    }

    private static IBar bar4(long timeMs) {
        return new FixedBar(timeMs, 1.093, 1.096, 1.091, 1.095, 5200d);
    }

    private static IBar flatBar(long timeMs) {
        return new FixedBar(timeMs, 1.093, 1.093, 1.093, 1.093, 0d);
    }

    private static IBar badBar(long timeMs) {
        return new FixedBar(timeMs, 1.093, 1.0905, 1.0925, 1.094, 900d);
    }

    /** Scripted IHistory. Boundaries derive from Period.getInterval inside the fake, standing in for the server. */
    private static final class Fake {
        final long lastTickTime;
        final List<IBar> scripted;
        final Map<String, Integer> called = new HashMap<String, Integer>();
        long barsFrom;
        long barsTo;
        OfferSide barsSide;
        boolean throwOnGetBars;

        Fake(long lastTickTime, List<IBar> scripted) {
            this.lastTickTime = lastTickTime;
            this.scripted = scripted;
        }

        int calls(String name) {
            Integer count = called.get(name);
            return count == null ? 0 : count.intValue();
        }

        IHistory history() {
            return (IHistory) Proxy.newProxyInstance(
                    IHistory.class.getClassLoader(),
                    new Class<?>[]{IHistory.class},
                    new InvocationHandler() {
                        @Override
                        public Object invoke(Object proxy, Method method, Object[] args) throws Throwable {
                            String name = method.getName();
                            Integer count = called.get(name);
                            called.put(name, Integer.valueOf(count == null ? 1 : count.intValue() + 1));
                            if ("getBarStart".equals(name)) {
                                long interval = ((Period) args[0]).getInterval();
                                long time = ((Long) args[1]).longValue();
                                return Long.valueOf(time - Math.floorMod(time, interval));
                            }
                            if ("getNextBarStart".equals(name)) {
                                long interval = ((Period) args[0]).getInterval();
                                long time = ((Long) args[1]).longValue();
                                return Long.valueOf(time - Math.floorMod(time, interval) + interval);
                            }
                            if ("getPreviousBarStart".equals(name)) {
                                long interval = ((Period) args[0]).getInterval();
                                long time = ((Long) args[1]).longValue();
                                return Long.valueOf(time - Math.floorMod(time, interval) - interval);
                            }
                            if ("getLastTick".equals(name)) {
                                return lastTickTime <= 0L ? null : tick(lastTickTime);
                            }
                            if ("getBars".equals(name) && args.length == 5) {
                                if (throwOnGetBars) {
                                    throw new JFException("scripted_history_failure");
                                }
                                barsSide = (OfferSide) args[2];
                                barsFrom = ((Long) args[3]).longValue();
                                barsTo = ((Long) args[4]).longValue();
                                return scripted;
                            }
                            throw new IllegalStateException("unexpected_history_call:" + name);
                        }
                    });
        }
    }

    private static ITick tick(final long timeMs) {
        return (ITick) Proxy.newProxyInstance(
                ITick.class.getClassLoader(),
                new Class<?>[]{ITick.class},
                new InvocationHandler() {
                    @Override
                    public Object invoke(Object proxy, Method method, Object[] args) {
                        if ("getTime".equals(method.getName())) {
                            return Long.valueOf(timeMs);
                        }
                        throw new IllegalStateException("unexpected_tick_call:" + method.getName());
                    }
                });
    }

    private static final class FixedBar implements IBar {
        private final long timeMs;
        private final double open;
        private final double high;
        private final double low;
        private final double close;
        private final double volume;

        FixedBar(long timeMs, double open, double high, double low, double close, double volume) {
            this.timeMs = timeMs;
            this.open = open;
            this.high = high;
            this.low = low;
            this.close = close;
            this.volume = volume;
        }

        @Override
        public long getTime() {
            return timeMs;
        }

        @Override
        public double getOpen() {
            return open;
        }

        @Override
        public double getHigh() {
            return high;
        }

        @Override
        public double getLow() {
            return low;
        }

        @Override
        public double getClose() {
            return close;
        }

        @Override
        public double getVolume() {
            return volume;
        }
    }
}
