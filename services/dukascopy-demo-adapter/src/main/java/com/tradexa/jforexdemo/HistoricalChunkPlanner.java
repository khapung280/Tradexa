package com.tradexa.jforexdemo;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.List;
import java.util.TimeZone;

/**
 * Inclusive UTC minute ranges for EURUSD M1 history.
 * Closed weekend minutes are recorded and are not requests.
 * {@code toInclusive} is the start of the last bar, matching {@code IHistory.getBars}.
 */
public final class HistoricalChunkPlanner {
    public static final long MINUTE_MS = 60_000L;
    public static final long MAX_OPEN_CHUNK_MS = 6L * 60L * MINUTE_MS;
    public static final long PRODUCTION_ENDPOINT_MS = 1_794_811_260_000L;

    private HistoricalChunkPlanner() {}

    public static final class Request {
        public final long fromInclusive;
        public final long toInclusive;

        public Request(long fromInclusive, long toInclusive) {
            this.fromInclusive = fromInclusive;
            this.toInclusive = toInclusive;
        }

        public int minutes() {
            return (int) ((toInclusive - fromInclusive) / MINUTE_MS) + 1;
        }
    }

    public static final class Closure {
        public final long fromInclusive;
        public final long toInclusive;

        public Closure(long fromInclusive, long toInclusive) {
            this.fromInclusive = fromInclusive;
            this.toInclusive = toInclusive;
        }
    }

    public static final class Plan {
        public final List<Request> requests;
        public final List<Closure> closures;

        public Plan(List<Request> requests, List<Closure> closures) {
            this.requests = Collections.unmodifiableList(requests);
            this.closures = Collections.unmodifiableList(closures);
        }
    }

    public static String invalidReason(long startInclusive, long endInclusive) {
        if (startInclusive <= 0L || endInclusive <= 0L || startInclusive % MINUTE_MS != 0L || endInclusive % MINUTE_MS != 0L || startInclusive > endInclusive) {
            return "invalid_request";
        }
        return "";
    }

    public static Plan plan(long startInclusive, long endInclusive) {
        if (invalidReason(startInclusive, endInclusive).length() != 0) {
            throw new IllegalArgumentException("invalid_request");
        }
        List<Request> requests = new ArrayList<Request>();
        List<Closure> closures = new ArrayList<Closure>();
        long cursor = startInclusive;
        while (cursor <= endInclusive) {
            if (isClosedMinute(cursor)) {
                long closureStart = cursor;
                long nextOpen = nextOpenMinute(cursor);
                long closureEnd = Math.min(endInclusive, nextOpen - MINUTE_MS);
                if (closureStart <= closureEnd) {
                    closures.add(new Closure(closureStart, closureEnd));
                }
                cursor = nextOpen;
                continue;
            }
            long sessionEnd = endInclusive;
            for (long probe = cursor; probe <= endInclusive; probe += MINUTE_MS) {
                if (isClosedMinute(probe)) {
                    sessionEnd = probe - MINUTE_MS;
                    break;
                }
            }
            long chunkStart = cursor;
            while (chunkStart <= sessionEnd) {
                long chunkEnd = chunkStart + MAX_OPEN_CHUNK_MS - MINUTE_MS;
                if (chunkEnd > sessionEnd) {
                    chunkEnd = sessionEnd;
                }
                requests.add(new Request(chunkStart, chunkEnd));
                chunkStart = chunkEnd + MINUTE_MS;
            }
            cursor = sessionEnd + MINUTE_MS;
        }
        return new Plan(requests, closures);
    }

    /**
     * Latest open minute at or before {@code endpoint}.
     * A Friday 22:00–Sunday 21:59 endpoint resolves to the preceding Friday 21:59.
     */
    public static long latestOpenMinute(long endpoint) {
        if (invalidReason(endpoint, endpoint).length() != 0) {
            throw new IllegalArgumentException("invalid_request");
        }
        if (!isClosedMinute(endpoint)) {
            return endpoint;
        }
        Calendar calendar = utc(endpoint);
        int day = calendar.get(Calendar.DAY_OF_WEEK);
        if (day == Calendar.SATURDAY) {
            calendar.add(Calendar.DAY_OF_MONTH, -1);
        } else if (day == Calendar.SUNDAY) {
            calendar.add(Calendar.DAY_OF_MONTH, -2);
        }
        calendar.set(Calendar.HOUR_OF_DAY, 21);
        calendar.set(Calendar.MINUTE, 59);
        calendar.set(Calendar.SECOND, 0);
        calendar.set(Calendar.MILLISECOND, 0);
        return calendar.getTimeInMillis();
    }

    /**
     * A one-minute step stays continuous.
     * A longer step is continuous only when both ends are open and every minute between them is closed.
     */
    public static boolean continuesHistoricalMinute(long previous, long current) {
        if (previous <= 0L || current <= previous || previous % MINUTE_MS != 0L || current % MINUTE_MS != 0L) {
            return false;
        }
        if (current - previous == MINUTE_MS) {
            return true;
        }
        if (isClosedMinute(previous) || isClosedMinute(current)) {
            return false;
        }
        for (long time = previous + MINUTE_MS; time < current; time += MINUTE_MS) {
            if (!isClosedMinute(time)) {
                return false;
            }
        }
        return true;
    }

    public static boolean isClosedMinute(long time) {
        Calendar calendar = utc(time);
        int day = calendar.get(Calendar.DAY_OF_WEEK);
        int hour = calendar.get(Calendar.HOUR_OF_DAY);
        if (day == Calendar.SATURDAY) {
            return true;
        }
        if (day == Calendar.FRIDAY && hour >= 22) {
            return true;
        }
        return day == Calendar.SUNDAY && hour < 22;
    }

    /**
     * Compares returned bar opens with an inclusive open request.
     * An empty array is an empty open interval, not a market closure.
     */
    public static String coverage(long fromInclusive, long toInclusive, long[] times) {
        if (times == null) {
            return "null_response";
        }
        if (times.length == 0) {
            return "empty_open_interval";
        }
        long previous = Long.MIN_VALUE;
        for (int i = 0; i < times.length; i++) {
            long time = times[i];
            if (time == previous) {
                return "duplicate_boundary";
            }
            if (time < previous) {
                return "reversed_timestamp";
            }
            previous = time;
        }
        if (times[0] != fromInclusive || times[times.length - 1] != toInclusive) {
            return "incomplete_coverage";
        }
        for (int i = 1; i < times.length; i++) {
            if (times[i] - times[i - 1] != MINUTE_MS) {
                return "missing_weekday_minute";
            }
        }
        long expected = (toInclusive - fromInclusive) / MINUTE_MS + 1L;
        if (times.length != expected) {
            return "incomplete_coverage";
        }
        return "complete";
    }

    private static long nextOpenMinute(long closedMinute) {
        Calendar calendar = utc(closedMinute);
        int day = calendar.get(Calendar.DAY_OF_WEEK);
        if (day == Calendar.SUNDAY) {
            return atHour(calendar, 22);
        }
        Calendar sunday = utc(closedMinute);
        int daysUntilSunday = Calendar.SUNDAY - day;
        if (daysUntilSunday < 0) {
            daysUntilSunday += 7;
        }
        sunday.add(Calendar.DAY_OF_MONTH, daysUntilSunday);
        return atHour(sunday, 22);
    }

    private static long atHour(Calendar calendar, int hour) {
        calendar.set(Calendar.HOUR_OF_DAY, hour);
        calendar.set(Calendar.MINUTE, 0);
        calendar.set(Calendar.SECOND, 0);
        calendar.set(Calendar.MILLISECOND, 0);
        return calendar.getTimeInMillis();
    }

    private static Calendar utc(long time) {
        Calendar calendar = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
        calendar.setTimeInMillis(time);
        return calendar;
    }
}
