package com.tradexa.jforexdemo;

import com.dukascopy.api.IBar;
import com.dukascopy.api.IHistory;
import com.dukascopy.api.ITick;
import com.dukascopy.api.Instrument;
import com.dukascopy.api.JFException;
import com.dukascopy.api.OfferSide;
import com.dukascopy.api.Period;

import java.util.ArrayList;
import java.util.List;

/** Reads completed EURUSD bars. The current forming bar is left out. */
public final class ClosedBarFetch {
    private static final int LOOKBACK = 420;
    private static final int MINIMUM = 200;

    private ClosedBarFetch() {}

    public static final class Pair {
        public final ClosedBarSeries.Series hourly;
        public final ClosedBarSeries.Series fourHour;

        public Pair(ClosedBarSeries.Series hourly, ClosedBarSeries.Series fourHour) {
            this.hourly = hourly;
            this.fourHour = fourHour;
        }
    }

    public static Pair read(IHistory history, long nowMs) {
        if (history == null) {
            return new Pair(ClosedBarSeries.unavailable("H1"), ClosedBarSeries.unavailable("H4"));
        }
        return new Pair(
                readOne(history, Period.ONE_HOUR, "H1", nowMs),
                readOne(history, Period.FOUR_HOURS, "H4", nowMs));
    }

    private static ClosedBarSeries.Series readOne(IHistory history, Period period, String timeframe, long nowMs) {
        try {
            ITick last = history.getLastTick(Instrument.EURUSD);
            if (last == null || last.getTime() <= 0L) {
                return new ClosedBarSeries.Series(timeframe, "current_bar_unavailable", new ArrayList<ClosedBarSeries.Bar>());
            }
            long previous = history.getPreviousBarStart(period, last.getTime());
            if (previous <= 0L) {
                return new ClosedBarSeries.Series(timeframe, "current_bar_unavailable", new ArrayList<ClosedBarSeries.Bar>());
            }
            long from = history.getTimeForNBarsBack(period, previous, LOOKBACK);
            List<IBar> loaded = history.getBars(Instrument.EURUSD, period, OfferSide.BID, from, previous);
            List<ClosedBarSeries.Bar> bars = new ArrayList<ClosedBarSeries.Bar>();
            if (loaded != null) {
                for (int i = 0; i < loaded.size(); i++) {
                    IBar bar = loaded.get(i);
                    if (bar == null || bar.getTime() > previous || bar.getTime() + period.getInterval() > nowMs) {
                        continue;
                    }
                    bars.add(new ClosedBarSeries.Bar(
                            bar.getTime(),
                            bar.getOpen(),
                            bar.getHigh(),
                            bar.getLow(),
                            bar.getClose(),
                            bar.getVolume()));
                }
            }
            return ClosedBarSeries.validate(timeframe, period.getInterval(), bars, nowMs, MINIMUM);
        } catch (JFException ex) {
            return new ClosedBarSeries.Series(timeframe, "history_" + ex.getClass().getSimpleName(), new ArrayList<ClosedBarSeries.Bar>());
        } catch (RuntimeException ex) {
            return new ClosedBarSeries.Series(timeframe, "history_" + ex.getClass().getSimpleName(), new ArrayList<ClosedBarSeries.Bar>());
        }
    }
}
