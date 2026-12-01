package com.tradexa.jforexdemo;

import org.junit.Test;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.TimeZone;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class StageOneTwelveTest {
    private static final long HOUR = 3_600_000L;

    @Test
    public void closedHourlyBarsPassAndFormingBarsDoNot() {
        long start = utc(2026, Calendar.NOVEMBER, 2, 0);
        List<ClosedBarSeries.Bar> bars = sequence(start, 200, HOUR);
        long now = start + 200L * HOUR;
        ClosedBarSeries.Series valid = ClosedBarSeries.validate("H1", HOUR, bars, now, 200);
        assertEquals("valid", valid.status);
        assertEquals(ClosedBarSeries.SOURCE_LABEL, valid.sourceLabel);
        assertFalse("DUKASCOPY_LIVE".equals(valid.sourceLabel));
        assertEquals(200, valid.bars.size());
        assertFalse(valid.encode().isEmpty());

        List<ClosedBarSeries.Bar> forming = new ArrayList<ClosedBarSeries.Bar>(bars);
        forming.add(bar(now, 1.1d));
        assertEquals("forming_bar", ClosedBarSeries.validate("H1", HOUR, forming, now, 200).status);
        assertEquals("future_timestamp", ClosedBarSeries.validate("H1", HOUR, java.util.Collections.singletonList(bar(now + HOUR, 1.1d)), now, 1).status);
    }

    @Test
    public void duplicatesOrderAndGapsAreRejected() {
        long start = utc(2026, Calendar.NOVEMBER, 2, 0);
        long now = start + 210L * HOUR;
        List<ClosedBarSeries.Bar> duplicate = sequence(start, 200, HOUR);
        ClosedBarSeries.Bar repeated = duplicate.get(10);
        duplicate.add(10, repeated);
        assertEquals("duplicate", ClosedBarSeries.validate("H1", HOUR, duplicate, now, 200).status);

        List<ClosedBarSeries.Bar> reversed = sequence(start, 200, HOUR);
        reversed.add(0, reversed.remove(reversed.size() - 1));
        assertEquals("out_of_order", ClosedBarSeries.validate("H1", HOUR, reversed, now, 200).status);

        List<ClosedBarSeries.Bar> hole = sequence(start, 100, HOUR);
        hole.addAll(sequence(start + 110L * HOUR, 100, HOUR));
        assertEquals("excessive_gap", ClosedBarSeries.validate("H1", HOUR, hole, now, 200).status);
        assertEquals("missing_bars", ClosedBarSeries.validate("H1", HOUR, new ArrayList<ClosedBarSeries.Bar>(), now, 200).status);
        assertEquals("insufficient_history", ClosedBarSeries.validate("H1", HOUR, sequence(start, 20, HOUR), start + 20L * HOUR, 200).status);
        assertEquals("incomplete", ClosedBarSeries.validate("H1", HOUR, java.util.Collections.singletonList(bar(start, Double.NaN)), start + HOUR, 1).status);

        List<ClosedBarSeries.Bar> placeholder = sequence(start, 200, HOUR);
        ClosedBarSeries.Bar traded = placeholder.get(40);
        placeholder.set(40, new ClosedBarSeries.Bar(traded.timeMs, traded.close, traded.close, traded.close, traded.close, 0d));
        assertEquals("excessive_gap", ClosedBarSeries.validate("H1", HOUR, placeholder, now, 200).status);
    }

    @Test
    public void weekendClosureStaysContinuous() {
        long friday = utc(2026, Calendar.NOVEMBER, 13, 21);
        long sunday = utc(2026, Calendar.NOVEMBER, 15, 22);
        assertTrue(ClosedBarSeries.expectedClosure(friday, sunday));
        List<ClosedBarSeries.Bar> bars = sequence(friday - 100L * HOUR, 101, HOUR);
        bars.addAll(sequence(sunday, 100, HOUR));
        long now = sunday + 100L * HOUR;
        assertEquals("valid", ClosedBarSeries.validate("H1", HOUR, bars, now, 200).status);
        List<ClosedBarSeries.Bar> withPlaceholder = new ArrayList<ClosedBarSeries.Bar>(bars);
        withPlaceholder.add(101, new ClosedBarSeries.Bar(friday + 2L * HOUR, 1.1d, 1.1d, 1.1d, 1.1d, 0d));
        assertEquals("valid", ClosedBarSeries.validate("H1", HOUR, withPlaceholder, now, 200).status);
        long wednesday = utc(2026, Calendar.NOVEMBER, 18, 12);
        assertFalse(ClosedBarSeries.expectedClosure(friday, wednesday));
    }

    private static List<ClosedBarSeries.Bar> sequence(long start, int count, long step) {
        List<ClosedBarSeries.Bar> bars = new ArrayList<ClosedBarSeries.Bar>();
        for (int i = 0; i < count; i++) {
            bars.add(bar(start + i * step, 1.1d + i * 0.00001d));
        }
        return bars;
    }

    private static ClosedBarSeries.Bar bar(long timeMs, double price) {
        return new ClosedBarSeries.Bar(timeMs, price, price + 0.0001d, price - 0.0001d, price, 1d);
    }

    private static long utc(int year, int month, int day, int hour) {
        Calendar calendar = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
        calendar.clear();
        calendar.set(year, month, day, hour, 0, 0);
        return calendar.getTimeInMillis();
    }
}
