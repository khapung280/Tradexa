package com.tradexa.jforexdemo;

/** Accepts only the installed IEngine.Type.DEMO name. Every other value fails closed. */
public final class AccountTypeGate {
    private AccountTypeGate() {}

    public static boolean accepted(String accountType) {
        return "DEMO".equals(accountType);
    }

    public static String rejectionCode(String accountType) {
        if (accepted(accountType)) {
            return "accepted";
        }
        if ("LIVE".equals(accountType)) {
            return "live_rejected";
        }
        if ("TEST".equals(accountType)) {
            return "test_rejected";
        }
        return "account_type_unverified";
    }
}
