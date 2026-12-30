package com.tradexa.jforexdemo;

/**
 * Startup failure text that is safe to put on the adapter protocol.
 * The class is the simple name the JVM reported. The message is capped,
 * control characters are removed, and the DEMO username and password are replaced.
 * No result code is created here.
 */
public final class FailureDetail {
    private static final int MESSAGE_LIMIT = 180;

    private FailureDetail() {}

    public static String className(String value) {
        if (value == null || !value.matches("[A-Za-z_][A-Za-z0-9_]{0,79}")) {
            return null;
        }
        return value;
    }

    public static String message(String value, String username, String password) {
        if (value == null) {
            return null;
        }
        String clean = value;
        if (password != null && password.length() > 0) {
            clean = clean.replace(password, "[redacted]");
        }
        if (username != null && username.length() > 0) {
            clean = clean.replace(username, "[redacted]");
        }
        StringBuilder out = new StringBuilder();
        int limit = Math.min(clean.length(), MESSAGE_LIMIT);
        for (int i = 0; i < limit; i++) {
            char current = clean.charAt(i);
            out.append(current < 0x20 ? ' ' : current);
        }
        String trimmed = out.toString().trim();
        return trimmed.length() == 0 ? null : trimmed;
    }
}
