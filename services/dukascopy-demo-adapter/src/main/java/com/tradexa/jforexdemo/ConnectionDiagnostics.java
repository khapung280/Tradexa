package com.tradexa.jforexdemo;

import java.io.IOException;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/**
 * Timestamped connection lifecycle records for one historical fetch attempt.
 * Records hold event codes, numbers, booleans, and exception class names only.
 * Credentials, account identifiers, and exception messages are never written.
 */
final class ConnectionDiagnostics {
    static final String FILE = "connection-diagnostics.jsonl";

    interface WallClock {
        long currentTimeMillis();
    }

    private final HistoricalM1Fetch.FetchDeadline deadline;
    private final WallClock clock;
    private final List<String> pending = new ArrayList<String>();
    private Path file;
    private String phase = "startup";
    private int sequence;
    private int connectCallbacks;
    private int disconnectCallbacks;

    ConnectionDiagnostics(HistoricalM1Fetch.FetchDeadline deadline) {
        this(deadline, new WallClock() {
            @Override
            public long currentTimeMillis() {
                return System.currentTimeMillis();
            }
        });
    }

    ConnectionDiagnostics(HistoricalM1Fetch.FetchDeadline deadline, WallClock clock) {
        this.deadline = deadline;
        this.clock = clock;
    }

    /** Records made before the attempt directory is known are written here first, in order. */
    synchronized void attach(Path attemptDir) {
        file = attemptDir.resolve(FILE);
        for (int i = 0; i < pending.size(); i++) {
            write(pending.get(i));
        }
        pending.clear();
    }

    synchronized void phase(String next) {
        phase = next;
    }

    synchronized int connectCallbacks() {
        return connectCallbacks;
    }

    synchronized int disconnectCallbacks() {
        return disconnectCallbacks;
    }

    synchronized void connectCallback() {
        connectCallbacks++;
        record("on_connect", "connectCallbacks", Integer.valueOf(connectCallbacks), "disconnectCallbacks", Integer.valueOf(disconnectCallbacks));
    }

    synchronized void disconnectCallback() {
        disconnectCallbacks++;
        record("on_disconnect", "connectCallbacks", Integer.valueOf(connectCallbacks), "disconnectCallbacks", Integer.valueOf(disconnectCallbacks));
    }

    /** Fields are name and value pairs. Values must be numbers, booleans, codes, or null. */
    synchronized void record(String event, Object... fields) {
        long now = clock.currentTimeMillis();
        sequence++;
        StringBuilder out = new StringBuilder();
        out.append("{\"seq\":").append(sequence);
        out.append(",\"event\":\"").append(text(event)).append('"');
        out.append(",\"phase\":\"").append(text(phase)).append('"');
        out.append(",\"atMs\":").append(now);
        out.append(",\"at\":\"").append(Instant.ofEpochMilli(now).toString()).append('"');
        out.append(",\"elapsedMs\":").append(deadline.elapsedMs());
        out.append(",\"remainingMs\":").append(deadline.remainingMs());
        for (int i = 0; i + 1 < fields.length; i += 2) {
            out.append(",\"").append(text(String.valueOf(fields[i]))).append("\":");
            value(out, fields[i + 1]);
        }
        out.append('}');
        if (file == null) {
            pending.add(out.toString());
        } else {
            write(out.toString());
        }
    }

    private void write(String line) {
        try {
            ChunkFetchDiagnostic.appendRaw(file, line);
        } catch (IOException ex) {
            // A diagnostic write failure must not change the fetch outcome.
        }
    }

    private static void value(StringBuilder out, Object value) {
        if (value == null) {
            out.append("null");
        } else if (value instanceof Long || value instanceof Integer || value instanceof Boolean) {
            out.append(value.toString());
        } else {
            out.append('"').append(text(value.toString())).append('"');
        }
    }

    private static String text(String value) {
        String clean = ChunkFetchDiagnostic.sanitize(value);
        StringBuilder out = new StringBuilder(clean.length());
        for (int i = 0; i < clean.length(); i++) {
            char current = clean.charAt(i);
            if (current == '"' || current == '\\') {
                out.append('\\').append(current);
            } else if (current < 0x20) {
                out.append(' ');
            } else {
                out.append(current);
            }
        }
        return out.toString();
    }
}
