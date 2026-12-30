package com.tradexa.jforexdemo;

import org.junit.Test;

import java.io.StringWriter;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

public class StartupFailureDetailTest {
    @Test
    public void sanitizerKeepsTheClassAndRemovesCredentials() {
        assertEquals("JFAuthenticationException", FailureDetail.className("JFAuthenticationException"));
        assertNull(FailureDetail.className("com.dukascopy.api.system.JFAuthenticationException"));
        assertNull(FailureDetail.className(null));
        assertNull(FailureDetail.message(null, "demo-user", "demo-secret"));
        String clean = FailureDetail.message("login failed for demo-user demo-secret\nnext", "demo-user", "demo-secret");
        assertEquals("login failed for [redacted] [redacted] next", clean);
        assertFalse(clean.contains("demo-secret"));
        assertFalse(clean.contains("demo-user"));
    }

    @Test
    public void startResponseKeepsTheAdapterCodeAndSanitizedException() throws Exception {
        StringWriter writer = new StringWriter();
        DemoConfig config = new DemoConfig(true, true, true, true, 15_000L, 10_000L, 1_000L, 3);
        ProtocolServer server = new ProtocolServer(config, new ProtocolServer.SessionFactory() {
            @Override
            public DemoSession open() {
                return new DemoSession() {
                    @Override
                    public void open(DemoSession.SessionEvents events) {
                        events.onStatus("connecting", null, null, "connecting");
                        events.onFailureDetail(
                                "JFAuthenticationException",
                                FailureDetail.message("rejected demo-secret", "demo-user", "demo-secret"));
                        events.onStatus("failed", null, null, "authentication_failed");
                    }

                    @Override
                    public void close() {
                    }
                };
            }
        }, writer);
        server.handle("{\"v\":1,\"kind\":\"request\",\"id\":\"start-1\",\"op\":\"start\"}");
        String output = writer.toString();
        assertFalse(output.contains("demo-secret"));
        Map<String, Object> response = JsonLine.parse(last(output));
        assertEquals(Boolean.FALSE, response.get("ok"));
        assertEquals("authentication_failed", response.get("code"));
        assertEquals("failed", response.get("connection"));
        assertEquals("JFAuthenticationException", response.get("exceptionClass"));
        assertEquals("rejected [redacted]", response.get("exceptionMessage"));
        assertTrue(output.contains("\"connection\":\"connecting\""));
    }

    @Test
    public void timeoutResponseDoesNotInventAnException() throws Exception {
        StringWriter writer = new StringWriter();
        DemoConfig config = new DemoConfig(true, true, true, true, 15_000L, 10_000L, 1_000L, 3);
        ProtocolServer server = new ProtocolServer(config, new ProtocolServer.SessionFactory() {
            @Override
            public DemoSession open() {
                return new DemoSession() {
                    @Override
                    public void open(DemoSession.SessionEvents events) {
                        events.onStatus("failed", null, null, "timeout");
                    }

                    @Override
                    public void close() {
                    }
                };
            }
        }, writer);
        server.handle("{\"v\":1,\"kind\":\"request\",\"id\":\"start-1\",\"op\":\"start\"}");
        Map<String, Object> response = JsonLine.parse(last(writer.toString()));
        assertEquals("timeout", response.get("code"));
        assertFalse(response.containsKey("exceptionClass"));
        assertFalse(response.containsKey("exceptionMessage"));
    }

    private static String last(String text) {
        String[] lines = text.split("\n");
        for (int i = lines.length - 1; i >= 0; i--) {
            if (lines[i].length() > 0) {
                return lines[i];
            }
        }
        return "";
    }
}
