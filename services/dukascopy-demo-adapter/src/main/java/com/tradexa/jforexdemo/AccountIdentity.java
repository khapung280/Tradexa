package com.tradexa.jforexdemo;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/** One-way account identity. The raw JForex account id is never stored on this object. */
public final class AccountIdentity {
    public static final String AVAILABLE = "available";
    public static final String UNAVAILABLE = "ACCOUNT_ID_UNAVAILABLE";

    public final String status;
    public final String fingerprint;

    private AccountIdentity(String status, String fingerprint) {
        this.status = status;
        this.fingerprint = fingerprint;
    }

    public static AccountIdentity unavailable() {
        return new AccountIdentity(UNAVAILABLE, null);
    }

    public static AccountIdentity fromRaw(String rawAccountId) {
        if (rawAccountId == null) {
            return unavailable();
        }
        String trimmed = rawAccountId.trim();
        if (trimmed.length() == 0) {
            return unavailable();
        }
        String fingerprint = sha256(trimmed);
        if (fingerprint == null) {
            return unavailable();
        }
        return new AccountIdentity(AVAILABLE, fingerprint);
    }

    private static String sha256(String value) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(hash.length * 2);
            for (int i = 0; i < hash.length; i++) {
                int unsigned = hash[i] & 0xff;
                hex.append(Character.forDigit(unsigned >>> 4, 16));
                hex.append(Character.forDigit(unsigned & 0x0f, 16));
            }
            return hex.toString();
        } catch (NoSuchAlgorithmException ex) {
            return null;
        }
    }
}
