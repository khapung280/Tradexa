package com.tradexa.jforexdemo;

/** Broker account fields that this stage is allowed to report. Order authorization is always false. */
public final class AccountSnapshot {
    public final String accountType;
    public final Boolean global;
    public final String currency;
    public final Double balance;
    public final Double equity;
    public final Double usedMargin;
    public final Double leverage;
    public final Double baseEquity;
    public final Double useOfLeverage;
    public final Double creditLine;
    public final Integer marginCutLevel;
    public final Integer overWeekEndLeverage;
    public final String accountState;
    public final Boolean connected;
    public final long observedAt;
    public final boolean fresh;
    public final String equityStatus;
    public final String accountIdStatus;
    public final String accountIdFingerprint;
    /** `login_cache` is `IContext.getAccount()`. `account_callback` is `IStrategy.onAccount`. */
    public final String observationSource;
    public final long observationSequence;

    private AccountSnapshot(
            String accountType,
            Boolean global,
            String currency,
            Double balance,
            Double equity,
            Double usedMargin,
            Double leverage,
            Double baseEquity,
            Double useOfLeverage,
            Double creditLine,
            Integer marginCutLevel,
            Integer overWeekEndLeverage,
            String accountState,
            Boolean connected,
            long observedAt,
            boolean fresh,
            String equityStatus,
            String accountIdStatus,
            String accountIdFingerprint,
            String observationSource,
            long observationSequence) {
        this.accountType = accountType;
        this.global = global;
        this.currency = currency;
        this.balance = balance;
        this.equity = equity;
        this.usedMargin = usedMargin;
        this.leverage = leverage;
        this.baseEquity = baseEquity;
        this.useOfLeverage = useOfLeverage;
        this.creditLine = creditLine;
        this.marginCutLevel = marginCutLevel;
        this.overWeekEndLeverage = overWeekEndLeverage;
        this.accountState = accountState;
        this.connected = connected;
        this.observedAt = observedAt;
        this.fresh = fresh;
        this.equityStatus = equityStatus;
        this.accountIdStatus = accountIdStatus;
        this.accountIdFingerprint = accountIdFingerprint;
        this.observationSource = observationSource;
        this.observationSequence = observationSequence;
    }

    public static AccountSnapshot of(
            String accountType,
            Boolean global,
            String currency,
            Double balance,
            Double equity,
            Double usedMargin,
            Double leverage,
            long observedAt,
            long nowMs,
            long maxAgeMs) {
        return detailed(
                accountType,
                global,
                currency,
                balance,
                equity,
                usedMargin,
                leverage,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                observedAt,
                nowMs,
                maxAgeMs,
                "login_cache",
                0L);
    }

    public static AccountSnapshot detailed(
            String accountType,
            Boolean global,
            String currency,
            Double balance,
            Double equity,
            Double usedMargin,
            Double leverage,
            Double baseEquity,
            Double useOfLeverage,
            Double creditLine,
            Integer marginCutLevel,
            Integer overWeekEndLeverage,
            String accountState,
            Boolean connected,
            long observedAt,
            long nowMs,
            long maxAgeMs,
            String observationSource,
            long observationSequence) {
        String status = equityStatus(equity);
        boolean fresh = "valid".equals(status) && nowMs >= observedAt && nowMs - observedAt <= maxAgeMs;
        if ("valid".equals(status) && !fresh) {
            status = "stale";
        }
        return new AccountSnapshot(
                accountType,
                global,
                currency,
                finiteOrNull(balance),
                finiteOrNull(equity),
                finiteOrNull(usedMargin),
                finiteOrNull(leverage),
                finiteOrNull(baseEquity),
                finiteOrNull(useOfLeverage),
                finiteOrNull(creditLine),
                marginCutLevel,
                overWeekEndLeverage,
                accountState,
                connected,
                observedAt,
                fresh,
                status,
                AccountIdentity.UNAVAILABLE,
                null,
                observationSource,
                observationSequence);
    }

    public static AccountSnapshot withAccountId(AccountSnapshot snapshot, String rawAccountId) {
        AccountIdentity identity = AccountIdentity.fromRaw(rawAccountId);
        return new AccountSnapshot(
                snapshot.accountType,
                snapshot.global,
                snapshot.currency,
                snapshot.balance,
                snapshot.equity,
                snapshot.usedMargin,
                snapshot.leverage,
                snapshot.baseEquity,
                snapshot.useOfLeverage,
                snapshot.creditLine,
                snapshot.marginCutLevel,
                snapshot.overWeekEndLeverage,
                snapshot.accountState,
                snapshot.connected,
                snapshot.observedAt,
                snapshot.fresh,
                snapshot.equityStatus,
                identity.status,
                identity.fingerprint,
                snapshot.observationSource,
                snapshot.observationSequence);
    }

    public static String equityStatus(Double equity) {
        if (equity == null || equity.isNaN() || equity.isInfinite()) {
            return "missing";
        }
        if (equity.doubleValue() == 0d) {
            return "zero";
        }
        if (equity.doubleValue() < 0d) {
            return "negative";
        }
        return "valid";
    }

    private static Double finiteOrNull(Double value) {
        if (value == null || value.isNaN() || value.isInfinite()) {
            return null;
        }
        return value;
    }
}
