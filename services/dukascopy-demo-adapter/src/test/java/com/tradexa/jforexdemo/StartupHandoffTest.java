package com.tradexa.jforexdemo;

import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

public class StartupHandoffTest {
    private static final String CREATION = "2026-12-05T13:38:51.649Z";
    private static final String SESSION = "11111111-2222-4333-8444-555555555555";
    private static final String CAPABILITY = "ab".repeat(32);

    @Test
    public void acceptsOneValidMessageAndBuildsALiveParentGuard() throws Exception {
        StartupHandoff.Outcome outcome = StartupHandoff.read(args(StartupAuthorization.sha256(CAPABILITY)), frame(message(CAPABILITY)), parent(true), null);
        assertTrue(outcome.ok);
        assertTrue(outcome.decision.startsWith("authorized"));
        assertEquals("parent_unavailable", outcome.accepted.guard().allow());
        assertEquals("parent_unavailable", StartupHandoff.brokerDecision(false, CREATION, CREATION));
        assertEquals("creation_mismatch", StartupHandoff.brokerDecision(true, "other", CREATION));
        assertEquals("allowed", StartupHandoff.brokerDecision(true, CREATION, CREATION));
    }

    @Test
    public void rejectsMissingInvalidAndReplayedCapabilities() {
        assertEquals("missing", StartupHandoff.read(args(StartupAuthorization.sha256(CAPABILITY)), new ByteArrayInputStream(new byte[0]), parent(true), null).decision);
        assertEquals("malformed", StartupHandoff.read(args(StartupAuthorization.sha256(CAPABILITY)), frame("not-a-capability"), parent(true), null).decision);
        assertEquals("capability_rejected", StartupHandoff.read(args(StartupAuthorization.sha256("cd".repeat(32))), frame(message(CAPABILITY)), parent(true), null).decision);
        InputStream once = frame(message(CAPABILITY));
        assertTrue(StartupHandoff.read(args(StartupAuthorization.sha256(CAPABILITY)), once, parent(true), null).ok);
        assertEquals("missing", StartupHandoff.read(args(StartupAuthorization.sha256(CAPABILITY)), once, parent(true), null).decision);
    }

    @Test
    public void rejectsParentSessionAndSizeFailuresWithoutAProtocolServer() throws Exception {
        assertEquals("parent_unavailable", StartupHandoff.read(args(StartupAuthorization.sha256(CAPABILITY)), frame(message(CAPABILITY)), parent(false), null).decision);
        assertEquals("pid_mismatch", StartupHandoff.read(new String[] {"tradexa-start-0123456789abcdef", "99", CREATION, SESSION, StartupAuthorization.sha256(CAPABILITY)}, frame(message(CAPABILITY)), parent(true), null).decision);
        assertEquals("creation_mismatch", StartupHandoff.read(new String[] {"tradexa-start-0123456789abcdef", "4242", "2020-01-01T00:00:00Z", SESSION, StartupAuthorization.sha256(CAPABILITY)}, frame(message(CAPABILITY)), parent(true), null).decision);
        assertEquals("session_mismatch", StartupHandoff.read(args(StartupAuthorization.sha256(CAPABILITY)), frame(message(CAPABILITY).replace(SESSION, "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee")), parent(true), null).decision);
        assertEquals("oversized", StartupHandoff.read(args(StartupAuthorization.sha256(CAPABILITY)), oversized(), parent(true), null).decision);
        assertEquals("timeout", StartupHandoff.read(args(StartupAuthorization.sha256(CAPABILITY)), blocking(), parent(true), null).decision);
        assertNull(StartupHandoff.read(args(StartupAuthorization.sha256(CAPABILITY)), frame("not-a-capability"), parent(true), null).accepted);
        String main = Files.readString(Path.of("src/main/java/com/tradexa/jforexdemo/DemoAdapterMain.java"));
        int gate = main.indexOf("StartupHandoff.exchange");
        int exit = main.indexOf("System.exit(2)");
        int protocol = main.indexOf("new ProtocolServer");
        assertTrue(gate >= 0 && exit > gate && protocol > exit);
        String session = Files.readString(Path.of("src/main/java/com/tradexa/jforexdemo/JforexReadOnlySession.java"));
        int connect = session.indexOf("next.connect(");
        int allow = session.lastIndexOf("brokerGuard.allow()", connect);
        assertTrue(allow >= 0 && connect > allow);
        assertFalse(session.substring(allow, connect).contains("ClientFactory"));
        assertFalse(HistoricalM1Fetch.brokerConnectPermitted());
    }

    private static StartupAuthorization.ParentEvidence parent(boolean alive) {
        return new StartupAuthorization.ParentEvidence(4242L, CREATION, "C:\\Program Files\\nodejs\\node.exe", alive);
    }

    private static String[] args(String hash) {
        return new String[] {"tradexa-start-0123456789abcdef", "4242", CREATION, SESSION, hash};
    }

    private static String message(String capability) {
        return "v1\n" + capability + "\n4242\n" + CREATION + "\n" + SESSION + "\n";
    }

    private static InputStream frame(String body) {
        byte[] text = body.getBytes(StandardCharsets.UTF_8);
        byte[] framed = new byte[4 + text.length];
        framed[0] = 0;
        framed[1] = 0;
        framed[2] = 0;
        framed[3] = (byte) text.length;
        System.arraycopy(text, 0, framed, 4, text.length);
        return new ByteArrayInputStream(framed);
    }

    private static InputStream oversized() {
        return new ByteArrayInputStream(new byte[] {0, 0, (byte) 0xC3, 0x50});
    }

    private static InputStream blocking() {
        return new InputStream() {
            @Override
            public int read() throws java.io.IOException {
                sleep();
                return -1;
            }

            @Override
            public int read(byte[] buffer, int off, int len) throws java.io.IOException {
                sleep();
                return -1;
            }

            private void sleep() throws java.io.IOException {
                try {
                    Thread.sleep(10_000);
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    throw new java.io.IOException("interrupted");
                }
            }
        };
    }
}
