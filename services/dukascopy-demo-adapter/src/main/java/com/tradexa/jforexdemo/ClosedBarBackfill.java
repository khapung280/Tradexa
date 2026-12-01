package com.tradexa.jforexdemo;

import com.dukascopy.api.IBar;
import com.dukascopy.api.IHistory;
import com.dukascopy.api.ITick;
import com.dukascopy.api.Instrument;
import com.dukascopy.api.JFException;
import com.dukascopy.api.OfferSide;
import com.dukascopy.api.Period;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Reconnect backfill for completed EURUSD bars.
 *
 * Bar boundaries come from {@code IHistory.getBarStart}, {@code IHistory.getNextBarStart} and
 * {@code IHistory.getPreviousBarStart} (JForex-API 2.13.99), never from timestamp arithmetic.
 * The missing interval is fetched with {@code IHistory.getBars(Instrument, Period, OfferSide, long, long)}.
 *
 * The read-only DEMO session does not call this class. These bars come from IHistory and are not
 * a verified DEMO signal source, so they must not initialize or repair the DEMO strategy series.
 *
 * Fail-closed contract: a chunk is accepted only when every bar is a validated completed bar and
 * the chunk covers the whole missing interval, allowing only the Friday-to-Sunday/Monday market
 * closure. Anything else returns zero bars with a status naming the failure, and the gap is
 * preserved for a later authorized recovery. Nothing here invents a bar or trims a gap silently.
 */
public final class ClosedBarBackfill {
    public static final String ORIGIN = "history_backfill";
    public static final String NO_GAP = "no_gap";
    public static final String BACKFILLED = "backfilled";
    public static final String NO_LAST_ACCEPTED = "no_last_accepted";
    public static final String MISALIGNED_LAST_ACCEPTED = "misaligned_last_accepted";
    public static final String CURRENT_BAR_UNAVAILABLE = "current_bar_unavailable";
    public static final String EMPTY_RESPONSE = "backfill_empty_response";
    public static final String INCOMPLETE_COVERAGE = "backfill_incomplete_coverage";
    public static final String DUPLICATE = "backfill_duplicate";
    public static final String OUT_OF_ORDER = "backfill_out_of_order";

    private ClosedBarBackfill() {}

    /** One backfill attempt. Zero bars unless {@code status} is {@link #BACKFILLED}. */
    public static final class Result {
        public final String timeframe;
        public final String status;
        /** First missing bar open, from getNextBarStart. Zero when it was never computed. */
        public final long firstMissingOpenMs;
        /** Last closed bar open, from getPreviousBarStart of the last tick. Zero when unknown. */
        public final long lastClosedOpenMs;
        public final List<ClosedBarSeries.Bar> bars;

        Result(String timeframe, String status, long firstMissingOpenMs, long lastClosedOpenMs, List<ClosedBarSeries.Bar> bars) {
            this.timeframe = timeframe;
            this.status = status;
            this.firstMissingOpenMs = firstMissingOpenMs;
            this.lastClosedOpenMs = lastClosedOpenMs;
            this.bars = Collections.unmodifiableList(bars);
        }
    }

    public static Result read(IHistory history, Period period, String timeframe, long lastAcceptedOpenMs, long nowMs) {
        if (history == null || period == null) {
            return fail(timeframe, "unavailable", 0L, 0L);
        }
        if (lastAcceptedOpenMs <= 0L) {
            return fail(timeframe, NO_LAST_ACCEPTED, 0L, 0L);
        }
        try {
            // The persisted timestamp must itself be an exact bar start according to the API.
            if (history.getBarStart(period, lastAcceptedOpenMs) != lastAcceptedOpenMs) {
                return fail(timeframe, MISALIGNED_LAST_ACCEPTED, 0L, 0L);
            }
            ITick tick = history.getLastTick(Instrument.EURUSD);
            if (tick == null || tick.getTime() <= 0L) {
                return fail(timeframe, CURRENT_BAR_UNAVAILABLE, 0L, 0L);
            }
            long lastClosed = history.getPreviousBarStart(period, tick.getTime());
            if (lastClosed <= 0L) {
                return fail(timeframe, CURRENT_BAR_UNAVAILABLE, 0L, 0L);
            }
            long firstMissing = history.getNextBarStart(period, lastAcceptedOpenMs);
            if (firstMissing <= lastAcceptedOpenMs) {
                return fail(timeframe, MISALIGNED_LAST_ACCEPTED, firstMissing, lastClosed);
            }
            if (firstMissing > lastClosed) {
                return new Result(timeframe, NO_GAP, firstMissing, lastClosed, new ArrayList<ClosedBarSeries.Bar>());
            }
            List<IBar> loaded = history.getBars(Instrument.EURUSD, period, OfferSide.BID, firstMissing, lastClosed);
            if (loaded == null || loaded.isEmpty()) {
                return fail(timeframe, EMPTY_RESPONSE, firstMissing, lastClosed);
            }
            return validate(period, timeframe, lastAcceptedOpenMs, firstMissing, lastClosed, loaded, nowMs);
        } catch (JFException ex) {
            return fail(timeframe, "history_" + ex.getClass().getSimpleName(), 0L, 0L);
        } catch (RuntimeException ex) {
            return fail(timeframe, "history_" + ex.getClass().getSimpleName(), 0L, 0L);
        }
    }

    private static Result validate(
            Period period,
            String timeframe,
            long lastAcceptedOpenMs,
            long firstMissing,
            long lastClosed,
            List<IBar> loaded,
            long nowMs) {
        long interval = period.getInterval();
        List<ClosedBarSeries.Bar> accepted = new ArrayList<ClosedBarSeries.Bar>();
        long previous = lastAcceptedOpenMs;
        for (int i = 0; i < loaded.size(); i++) {
            IBar bar = loaded.get(i);
            if (bar == null) {
                return fail(timeframe, "backfill_invalid:missing_bar", firstMissing, lastClosed);
            }
            String reason = CompletedBar.reason(
                    bar.getTime(), bar.getOpen(), bar.getHigh(), bar.getLow(), bar.getClose(), bar.getVolume(), interval, nowMs);
            if (reason.length() > 0) {
                return fail(timeframe, "backfill_invalid:" + reason, firstMissing, lastClosed);
            }
            if (bar.getTime() == previous) {
                return fail(timeframe, DUPLICATE, firstMissing, lastClosed);
            }
            if (bar.getTime() < previous) {
                return fail(timeframe, OUT_OF_ORDER, firstMissing, lastClosed);
            }
            if (bar.getVolume() == 0d) {
                // A stored flat closure bar carries no trade. It is skipped, not accepted,
                // and the closure span is still checked below on the next traded bar.
                continue;
            }
            long step = bar.getTime() - previous;
            if (step != interval && !ClosedBarSeries.expectedClosure(previous, bar.getTime())) {
                // A weekday hole is a preserved gap, never a bar to synthesize or skip.
                return fail(timeframe, INCOMPLETE_COVERAGE, firstMissing, lastClosed);
            }
            previous = bar.getTime();
            accepted.add(new ClosedBarSeries.Bar(bar.getTime(), bar.getOpen(), bar.getHigh(), bar.getLow(), bar.getClose(), bar.getVolume()));
        }
        if (accepted.isEmpty()) {
            return fail(timeframe, EMPTY_RESPONSE, firstMissing, lastClosed);
        }
        if (previous != lastClosed) {
            // The chunk stopped before the last closed bar: the tail is missing, so the
            // whole chunk is rejected and the gap stays visible.
            return fail(timeframe, INCOMPLETE_COVERAGE, firstMissing, lastClosed);
        }
        return new Result(timeframe, BACKFILLED, firstMissing, lastClosed, accepted);
    }

    private static Result fail(String timeframe, String status, long firstMissing, long lastClosed) {
        return new Result(timeframe, status, firstMissing, lastClosed, new ArrayList<ClosedBarSeries.Bar>());
    }
}
