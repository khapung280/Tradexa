package com.tradexa.jforexdemo;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Arrays;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * Reads one startup capability from a Windows named pipe before the protocol server exists.
 * The pipe name, parent pid, creation time, session id, and capability hash are discovery data.
 * The capability itself is not taken from argv, the environment, a file, or stdin.
 * A same-user process can open the pipe. This check does not stop that.
 * Delivering the bytes once is application behavior, not an OS guarantee.
 */
public final class StartupHandoff {
    static final int MAX_BODY = 512;

    private StartupHandoff() {}

    public interface BrokerStartGuard {
        String allow();
    }

    public static final class Accepted {
        private final ProcessHandle parent;
        private final String creation;

        Accepted(ProcessHandle parent, String creation) {
            this.parent = parent;
            this.creation = creation;
        }

        public BrokerStartGuard guard() {
            return () -> brokerDecision(parent != null && parent.isAlive(),
                    parent == null ? "" : parent.info().startInstant().map(Instant::toString).orElse(""),
                    creation);
        }
    }

    static String brokerDecision(boolean alive, String actualCreation, String expectedCreation) {
        if (!alive) {
            return "parent_unavailable";
        }
        return expectedCreation.equals(actualCreation) ? "allowed" : "creation_mismatch";
    }

    public static Accepted exchange(String[] args) {
        ProcessHandle parent = ProcessHandle.current().parent().orElse(null);
        String creation = parent == null ? "" : parent.info().startInstant().map(Instant::toString).orElse("");
        String executable = parent == null ? "" : parent.info().command().orElse("");
        StartupAuthorization.ParentEvidence evidence = new StartupAuthorization.ParentEvidence(
                parent == null ? 0L : parent.pid(), creation, executable, parent != null && parent.isAlive());
        Outcome outcome = read(args, null, evidence, parent);
        if (!outcome.ok) {
            System.err.println(outcome.decision);
            return null;
        }
        return outcome.accepted;
    }

    static Outcome read(String[] args, InputStream supplied, StartupAuthorization.ParentEvidence evidence, ProcessHandle handle) {
        if (args == null || args.length != 5) {
            return Outcome.fail("startup_arguments_missing");
        }
        String pipeName = args[0];
        String expectedPid = args[1];
        String expectedCreation = args[2];
        String session = args[3];
        String expectedHash = args[4];
        if (!pipeName.matches("[a-z0-9-]{8,80}") || !expectedPid.matches("[1-9][0-9]{0,9}")
                || expectedCreation.length() == 0 || expectedCreation.length() > 40 || expectedCreation.indexOf('\n') >= 0
                || !session.matches("[0-9a-f-]{36}") || !expectedHash.matches("[0-9a-f]{64}")) {
            return Outcome.fail("startup_arguments_rejected");
        }
        String parentDecision = StartupAuthorization.parentAccepted(evidence);
        if (!"parent_verified".equals(parentDecision)) {
            return Outcome.fail(parentDecision);
        }
        if (evidence.pid != Long.parseLong(expectedPid)) {
            return Outcome.fail("pid_mismatch");
        }
        if (!expectedCreation.equals(evidence.creationFileTime)) {
            return Outcome.fail("creation_mismatch");
        }
        InputStream stream = supplied;
        String api = supplied == null ? "Files.newInputStream" : "supplied";
        byte[] body;
        try {
            body = stream == null ? openAndRead(pipeName) : readBounded(stream);
        } catch (TimeoutException ex) {
            return Outcome.fail("timeout");
        } catch (IllegalArgumentException ex) {
            return Outcome.fail("oversized".equals(ex.getMessage()) ? "oversized" : "malformed");
        } catch (java.io.IOException ex) {
            return Outcome.fail("open_failed");
        } catch (Exception ex) {
            return Outcome.fail("malformed");
        } finally {
            if (stream != null) {
                try {
                    stream.close();
                } catch (Exception ignored) {
                    // The decision is already fixed. Closing must not open a broker session.
                }
            }
        }
        if (body == null) {
            return Outcome.fail("missing");
        }
        String text = new String(body, StandardCharsets.UTF_8);
        Arrays.fill(body, (byte) 0);
        String[] lines = text.trim().split("\n");
        if (lines.length != 5 || !"v1".equals(lines[0]) || !lines[1].matches("[0-9a-f]{64}")) {
            return Outcome.fail("malformed");
        }
        if (!expectedPid.equals(lines[2]) || !expectedCreation.equals(lines[3]) || !session.equals(lines[4])) {
            return Outcome.fail("session_mismatch");
        }
        String decision = StartupAuthorization.decide(evidence, lines[1], expectedHash);
        lines[1] = "";
        if (!"authorized".equals(decision)) {
            return Outcome.fail(decision);
        }
        return Outcome.ok(new Accepted(handle, evidence.creationFileTime), api);
    }

    private static byte[] openAndRead(String pipeName) throws Exception {
        ExecutorService pool = Executors.newSingleThreadExecutor();
        Future<byte[]> read = pool.submit(() -> {
            Opened opened = open(pipeName);
            if (opened.stream == null) {
                throw new java.io.IOException("open_failed");
            }
            try {
                return readNow(opened.stream);
            } finally {
                opened.stream.close();
            }
        });
        try {
            return read.get(1500, TimeUnit.MILLISECONDS);
        } catch (TimeoutException ex) {
            read.cancel(true);
            throw ex;
        } catch (ExecutionException ex) {
            Throwable cause = ex.getCause() == null ? ex : ex.getCause();
            if (cause instanceof IllegalArgumentException) {
                throw (IllegalArgumentException) cause;
            }
            if (cause instanceof java.io.IOException) {
                throw (java.io.IOException) cause;
            }
            throw ex;
        } finally {
            pool.shutdownNow();
        }
    }

    private static Opened open(String pipeName) {
        Path path = Path.of("\\\\.\\pipe\\" + pipeName);
        try {
            return new Opened(Files.newInputStream(path), "Files.newInputStream");
        } catch (Exception ex) {
            return new Opened(null, "none");
        }
    }

    private static byte[] readBounded(InputStream in) throws Exception {
        ExecutorService pool = Executors.newSingleThreadExecutor();
        Future<byte[]> read = pool.submit(() -> readNow(in));
        try {
            return read.get(1500, TimeUnit.MILLISECONDS);
        } catch (TimeoutException ex) {
            read.cancel(true);
            throw ex;
        } catch (ExecutionException ex) {
            Throwable cause = ex.getCause() == null ? ex : ex.getCause();
            if (cause instanceof IllegalArgumentException) {
                throw (IllegalArgumentException) cause;
            }
            throw ex;
        } finally {
            pool.shutdownNow();
        }
    }

    private static byte[] readNow(InputStream in) throws Exception {
        byte[] header = in.readNBytes(4);
        if (header.length == 0) {
            return null;
        }
        if (header.length != 4) {
            throw new IllegalArgumentException("short_header");
        }
        int length = ((header[0] & 0xff) << 24) | ((header[1] & 0xff) << 16) | ((header[2] & 0xff) << 8) | (header[3] & 0xff);
        if (length < 0 || length > MAX_BODY) {
            throw new IllegalArgumentException("oversized");
        }
        byte[] body = in.readNBytes(length);
        if (body.length != length) {
            throw new IllegalArgumentException("short_body");
        }
        return body;
    }

    static final class Outcome {
        final boolean ok;
        final String decision;
        final Accepted accepted;

        private Outcome(boolean ok, String decision, Accepted accepted) {
            this.ok = ok;
            this.decision = decision;
            this.accepted = accepted;
        }

        static Outcome fail(String decision) {
            return new Outcome(false, decision, null);
        }

        static Outcome ok(Accepted accepted, String api) {
            return new Outcome(true, "authorized:" + api, accepted);
        }
    }

    private static final class Opened {
        final InputStream stream;
        final String api;

        Opened(InputStream stream, String api) {
            this.stream = stream;
            this.api = api;
        }
    }
}
