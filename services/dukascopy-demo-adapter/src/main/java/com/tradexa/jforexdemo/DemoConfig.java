package com.tradexa.jforexdemo;

import java.util.Map;

/** Read-only DEMO flags. Credential values are not retained here and must not be logged. */
public final class DemoConfig {
    public static final String DEMO_JNLP = "http://platform.dukascopy.com/demo_3/jforex_3.jnlp";
    public static final String SOURCE = "dukascopy_jforex_demo";
    public static final long DEFAULT_QUOTE_MAX_AGE_MS = 15_000L;
    public static final long DEFAULT_EQUITY_MAX_AGE_MS = 10_000L;
    public static final long DEFAULT_CONNECT_TIMEOUT_MS = 30_000L;
    public static final int DEFAULT_MAX_ATTEMPTS = 3;

    public final boolean readOnlyEnabled;
    public final boolean accountConfirmed;
    public final boolean usernamePresent;
    public final boolean passwordPresent;
    public final long quoteMaxAgeMs;
    public final long equityMaxAgeMs;
    public final long connectTimeoutMs;
    public final int maxAttempts;

    public DemoConfig(
            boolean readOnlyEnabled,
            boolean accountConfirmed,
            boolean usernamePresent,
            boolean passwordPresent,
            long quoteMaxAgeMs,
            long equityMaxAgeMs,
            long connectTimeoutMs,
            int maxAttempts) {
        this.readOnlyEnabled = readOnlyEnabled;
        this.accountConfirmed = accountConfirmed;
        this.usernamePresent = usernamePresent;
        this.passwordPresent = passwordPresent;
        this.quoteMaxAgeMs = quoteMaxAgeMs;
        this.equityMaxAgeMs = equityMaxAgeMs;
        this.connectTimeoutMs = connectTimeoutMs;
        this.maxAttempts = maxAttempts;
    }

    public static DemoConfig fromEnv(Map<String, String> env) {
        return new DemoConfig(
                "true".equals(env.get("TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED")),
                "true".equals(env.get("TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED")),
                present(env.get("JFOREX_DEMO_USERNAME")),
                present(env.get("JFOREX_DEMO_PASSWORD")),
                positive(env.get("TRADEXA_JFOREX_QUOTE_MAX_AGE_MS"), DEFAULT_QUOTE_MAX_AGE_MS),
                positive(env.get("TRADEXA_JFOREX_EQUITY_MAX_AGE_MS"), DEFAULT_EQUITY_MAX_AGE_MS),
                positive(env.get("TRADEXA_JFOREX_CONNECT_TIMEOUT_MS"), DEFAULT_CONNECT_TIMEOUT_MS),
                DEFAULT_MAX_ATTEMPTS);
    }

    /** Where fromEnv took the connect timeout from, as a code. The raw value is never returned. */
    public static String connectTimeoutSource(Map<String, String> env) {
        String raw = env.get("TRADEXA_JFOREX_CONNECT_TIMEOUT_MS");
        if (raw == null || raw.trim().length() == 0) {
            return "default";
        }
        return positive(raw, 0L) > 0L ? "environment" : "environment_invalid";
    }

    public boolean canAttemptLogin() {
        return readOnlyEnabled && accountConfirmed && usernamePresent && passwordPresent;
    }

    public String missingCode() {
        if (!readOnlyEnabled || !accountConfirmed) {
            return "authorization_disabled";
        }
        if (!usernamePresent || !passwordPresent) {
            return "credentials_missing";
        }
        return "ready";
    }

    private static boolean present(String value) {
        return value != null && value.trim().length() > 0;
    }

    private static long positive(String raw, long fallback) {
        if (raw == null || raw.trim().length() == 0) {
            return fallback;
        }
        try {
            long parsed = Long.parseLong(raw.trim());
            return parsed > 0 ? parsed : fallback;
        } catch (NumberFormatException ex) {
            return fallback;
        }
    }
}
