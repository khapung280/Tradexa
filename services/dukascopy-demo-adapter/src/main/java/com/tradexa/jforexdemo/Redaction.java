package com.tradexa.jforexdemo;

public final class Redaction {
    private Redaction() {}

    public static String redact(String text, String secret) {
        if (text == null || secret == null || secret.length() == 0 || !text.contains(secret)) {
            return text;
        }
        return text.replace(secret, "[redacted]");
    }
}
