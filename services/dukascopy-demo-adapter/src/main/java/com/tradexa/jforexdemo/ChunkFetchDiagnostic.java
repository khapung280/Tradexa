package com.tradexa.jforexdemo;

import org.apache.log4j.Appender;
import org.apache.log4j.AppenderSkeleton;
import org.apache.log4j.Level;
import org.apache.log4j.Logger;
import org.apache.log4j.spi.LoggingEvent;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

/** One chunk result. An empty open interval stays a failure and is not a closure. */
public final class ChunkFetchDiagnostic {
    /** SDK connection stages (SSL, protocol, authorization, ping, reconnect) log here at INFO and WARN. */
    static final String TRANSPORT_LOGGER = "com.dukascopy.dds4.transport";
    static final int TRANSPORT_LINE_LIMIT = 400;

    public final String attemptId;
    public final int chunkIndex;
    public final long startMs;
    public final long endMs;
    public final long durationMs;
    public final String status;
    public final int candleCount;
    public final Long firstCandleMs;
    public final Long lastCandleMs;
    public final int retryCount;
    public final String errorClassification;

    private ChunkFetchDiagnostic(
            String attemptId,
            int chunkIndex,
            long startMs,
            long endMs,
            long durationMs,
            String status,
            int candleCount,
            Long firstCandleMs,
            Long lastCandleMs,
            int retryCount,
            String errorClassification) {
        this.attemptId = attemptId;
        this.chunkIndex = chunkIndex;
        this.startMs = startMs;
        this.endMs = endMs;
        this.durationMs = durationMs;
        this.status = status;
        this.candleCount = candleCount;
        this.firstCandleMs = firstCandleMs;
        this.lastCandleMs = lastCandleMs;
        this.retryCount = retryCount;
        this.errorClassification = errorClassification;
    }

    public static ChunkFetchDiagnostic pending(String attemptId, int chunkIndex, long startMs, long endMs) {
        return pending(attemptId, chunkIndex, startMs, endMs, 0);
    }

    public static ChunkFetchDiagnostic pending(String attemptId, int chunkIndex, long startMs, long endMs, int retryCount) {
        return new ChunkFetchDiagnostic(attemptId, chunkIndex, startMs, endMs, 0L, "", 0, null, null, retryCount, "pending");
    }

    public static ChunkFetchDiagnostic invalid(String attemptId, int chunkIndex, long startMs, long endMs) {
        return new ChunkFetchDiagnostic(attemptId, chunkIndex, startMs, endMs, 0L, "invalid_request", 0, null, null, 0, "invalid_request");
    }

    public static ChunkFetchDiagnostic timeout(String attemptId, int chunkIndex, long startMs, long endMs, long durationMs, int retryCount, String reason) {
        return new ChunkFetchDiagnostic(attemptId, chunkIndex, startMs, endMs, durationMs, reason, 0, null, null, retryCount, reason);
    }

    public static ChunkFetchDiagnostic apiError(String attemptId, int chunkIndex, long startMs, long endMs, long durationMs, int retryCount, String message) {
        return new ChunkFetchDiagnostic(attemptId, chunkIndex, startMs, endMs, durationMs, "api_error", 0, null, null, retryCount, sanitize(message));
    }

    public static ChunkFetchDiagnostic fromBars(String attemptId, int chunkIndex, long startMs, long endMs, long durationMs, int retryCount, long[] times) {
        if (times == null) {
            return new ChunkFetchDiagnostic(attemptId, chunkIndex, startMs, endMs, durationMs, "null_response", 0, null, null, retryCount, "null_response");
        }
        String coverage = HistoricalChunkPlanner.coverage(startMs, endMs, times);
        if ("empty_open_interval".equals(coverage)) {
            return new ChunkFetchDiagnostic(attemptId, chunkIndex, startMs, endMs, durationMs, "empty_open_interval", 0, null, null, retryCount, "empty_open_interval");
        }
        if ("null_response".equals(coverage)) {
            return new ChunkFetchDiagnostic(attemptId, chunkIndex, startMs, endMs, durationMs, "null_response", 0, null, null, retryCount, "null_response");
        }
        Long first = times.length == 0 ? null : Long.valueOf(times[0]);
        Long last = times.length == 0 ? null : Long.valueOf(times[times.length - 1]);
        String error = "complete".equals(coverage) ? "" : coverage;
        return new ChunkFetchDiagnostic(attemptId, chunkIndex, startMs, endMs, durationMs, "bars", times.length, first, last, retryCount, error);
    }

    public boolean failed() {
        return !"bars".equals(status) || errorClassification.length() != 0;
    }

    public String toJson() {
        StringBuilder out = new StringBuilder();
        out.append("{\"attemptId\":\"").append(escape(attemptId)).append('"');
        out.append(",\"chunkIndex\":").append(chunkIndex);
        out.append(",\"startMs\":").append(startMs);
        out.append(",\"endMs\":").append(endMs);
        out.append(",\"durationMs\":").append(durationMs);
        out.append(",\"status\":\"").append(escape(status)).append('"');
        out.append(",\"candleCount\":").append(candleCount);
        out.append(",\"firstCandleMs\":").append(firstCandleMs == null ? "null" : firstCandleMs.toString());
        out.append(",\"lastCandleMs\":").append(lastCandleMs == null ? "null" : lastCandleMs.toString());
        out.append(",\"retryCount\":").append(retryCount);
        out.append(",\"errorClassification\":\"").append(escape(errorClassification)).append("\"}");
        return out.toString();
    }

    public static void append(Path file, ChunkFetchDiagnostic record) throws IOException {
        appendRaw(file, record.toJson());
    }

    public static void appendRaw(Path file, String line) throws IOException {
        Path parent = file.getParent();
        if (parent != null) {
            Files.createDirectories(parent);
        }
        separateTornTail(file);
        byte[] bytes = (line + "\n").getBytes(StandardCharsets.UTF_8);
        try (FileChannel channel = FileChannel.open(file, StandardOpenOption.CREATE, StandardOpenOption.WRITE, StandardOpenOption.APPEND)) {
            channel.write(ByteBuffer.wrap(bytes));
            channel.force(true);
        }
    }

    /** Keeps a torn final line intact and starts the next record on its own line. */
    static void separateTornTail(Path file) throws IOException {
        if (!Files.isRegularFile(file)) {
            return;
        }
        long size = Files.size(file);
        if (size == 0L) {
            return;
        }
        byte[] last = new byte[1];
        try (FileChannel channel = FileChannel.open(file, StandardOpenOption.READ)) {
            channel.position(size - 1L);
            if (channel.read(ByteBuffer.wrap(last)) == 1 && last[0] == '\n') {
                return;
            }
        }
        try (FileChannel channel = FileChannel.open(file, StandardOpenOption.WRITE, StandardOpenOption.APPEND)) {
            channel.write(ByteBuffer.wrap(new byte[] {'\n'}));
            channel.force(true);
        }
    }

    public static String sanitize(String message) {
        if (message == null || message.length() == 0) {
            return "";
        }
        String value = message.replaceAll("(?i)(password|username|secret|account)\\s*[:=]?\\s*\\S+", "$1=[redacted]");
        value = value.replaceAll("\\d{6,}", "[redacted]");
        value = value.replace("\r", " ").replace("\n", " ");
        if (value.length() > 200) {
            value = value.substring(0, 200);
        }
        return value;
    }

    /**
     * Stricter than {@link #sanitize} for SDK log text: exact secret values, session and user identifiers,
     * tokens, e-mail addresses, and message payloads are removed before the general rules apply.
     */
    public static String sanitizeLog(String message, List<String> secrets) {
        if (message == null || message.length() == 0) {
            return "";
        }
        String value = message;
        for (int i = 0; i < secrets.size(); i++) {
            value = value.replace(secrets.get(i), "[redacted]");
        }
        value = value.replaceAll("(?is)\\b(message|request|response)\\s*:.*", "$1: [redacted]");
        value = value.replaceAll("(?i)\\b(session\\s*id|user\\s*name|user\\s*id|login|passw\\w*|ticket|token|e-?mail)\\s*[:=]?\\s*(\\[[^\\]]*\\]|\\S+)", "$1=[redacted]");
        value = value.replaceAll("[\\w.+-]+@[\\w-]+(\\.[\\w-]+)+", "[redacted]");
        value = value.replaceAll("[A-Za-z0-9+/=_-]{32,}", "[redacted]");
        return sanitize(value);
    }

    /** Captures ERROR and above from any logger, as before, plus INFO and WARN from the SDK transport. */
    public static Appender installCapture(final Path file, String... secrets) {
        final List<String> redact = secretValues(secrets);
        final AtomicInteger transportLines = new AtomicInteger();
        Logger.getLogger(TRANSPORT_LOGGER).setLevel(Level.INFO);
        Appender appender = new AppenderSkeleton() {
            @Override
            protected void append(LoggingEvent event) {
                if (!event.getLevel().isGreaterOrEqual(Level.ERROR)) {
                    if (!event.getLevel().isGreaterOrEqual(Level.INFO) || !transportLogger(event.getLoggerName())) {
                        return;
                    }
                    int count = transportLines.incrementAndGet();
                    if (count > TRANSPORT_LINE_LIMIT + 1) {
                        return;
                    }
                    if (count == TRANSPORT_LINE_LIMIT + 1) {
                        write(file, Instant.ofEpochMilli(event.getTimeStamp()) + " WARN tradexa transport_capture_limit_reached");
                        return;
                    }
                }
                String line = Instant.ofEpochMilli(event.getTimeStamp()) + " " + event.getLevel().toString() + " " + event.getLoggerName() + " " + sanitizeLog(event.getRenderedMessage(), redact);
                write(file, line);
            }

            @Override
            public void close() {
            }

            @Override
            public boolean requiresLayout() {
                return false;
            }
        };
        Logger.getRootLogger().addAppender(appender);
        return appender;
    }

    static boolean transportLogger(String name) {
        return name != null && (name.equals(TRANSPORT_LOGGER) || name.startsWith(TRANSPORT_LOGGER + "."));
    }

    private static List<String> secretValues(String[] secrets) {
        List<String> values = new ArrayList<String>();
        if (secrets != null) {
            for (int i = 0; i < secrets.length; i++) {
                if (secrets[i] != null && secrets[i].length() > 0) {
                    values.add(secrets[i]);
                }
            }
        }
        Collections.sort(values, new Comparator<String>() {
            @Override
            public int compare(String left, String right) {
                return right.length() - left.length();
            }
        });
        return values;
    }

    private static void write(Path file, String line) {
        try {
            appendRaw(file, line);
        } catch (IOException ex) {
            // A log-file failure must not replace the chunk diagnostic already written.
        }
    }

    private static String escape(String value) {
        return value.replace("\\", "\\\\").replace("\"", "\\\"");
    }
}
