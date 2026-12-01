package com.tradexa.jforexdemo;

import java.math.BigDecimal;

/**
 * Converts Tradexa standard lots into JForex API amount units.
 * One standard lot is 100,000 base units. One API amount unit is 1,000,000 base units.
 * This class does not submit an order.
 */
public final class AmountConversion {
    public static final BigDecimal BASE_UNITS_PER_LOT = new BigDecimal("100000");
    public static final BigDecimal BASE_UNITS_PER_API_UNIT = new BigDecimal("1000000");

    private AmountConversion() {
    }

    public static Result convertLots(String lots, long minContracts, long incrementContracts, long amountPerContract) {
        if (minContracts <= 0L || incrementContracts <= 0L || amountPerContract <= 0L) {
            return Result.failure("invalid_spec");
        }
        if (lots == null) {
            return Result.failure("invalid_amount");
        }
        String text = lots.trim();
        if (text.length() == 0 || "NaN".equals(text) || "Infinity".equals(text) || "-Infinity".equals(text)) {
            return Result.failure("invalid_amount");
        }
        BigDecimal value;
        try {
            value = new BigDecimal(text);
        } catch (NumberFormatException ex) {
            return Result.failure("invalid_amount");
        }
        if (value.signum() <= 0) {
            return Result.failure("invalid_amount");
        }
        BigDecimal unitsDecimal = value.multiply(BASE_UNITS_PER_LOT);
        if (unitsDecimal.stripTrailingZeros().scale() > 0) {
            return Result.failure("invalid_amount");
        }
        long baseUnits;
        try {
            baseUnits = unitsDecimal.longValueExact();
        } catch (ArithmeticException ex) {
            return Result.failure("invalid_amount");
        }
        if (baseUnits % amountPerContract != 0L) {
            return Result.failure("unsupported_increment");
        }
        long contracts = baseUnits / amountPerContract;
        if (contracts < minContracts) {
            return Result.failure("below_minimum");
        }
        if ((contracts - minContracts) % incrementContracts != 0L) {
            return Result.failure("unsupported_increment");
        }
        return Result.success(plain(value), Long.toString(baseUnits), Long.toString(contracts), apiAmount(baseUnits));
    }

    private static String apiAmount(long baseUnits) {
        long whole = baseUnits / 1_000_000L;
        long fraction = baseUnits % 1_000_000L;
        if (fraction == 0L) {
            return Long.toString(whole);
        }
        String digits = Long.toString(fraction);
        StringBuilder padded = new StringBuilder();
        for (int i = digits.length(); i < 6; i++) {
            padded.append('0');
        }
        padded.append(digits);
        int end = padded.length();
        while (end > 0 && padded.charAt(end - 1) == '0') {
            end--;
        }
        return whole + "." + padded.substring(0, end);
    }

    private static String plain(BigDecimal value) {
        return value.stripTrailingZeros().toPlainString();
    }

    public static final class Result {
        public final boolean ok;
        public final String error;
        public final String lots;
        public final String baseUnits;
        public final String contracts;
        public final String apiAmount;

        private Result(boolean ok, String error, String lots, String baseUnits, String contracts, String apiAmount) {
            this.ok = ok;
            this.error = error;
            this.lots = lots;
            this.baseUnits = baseUnits;
            this.contracts = contracts;
            this.apiAmount = apiAmount;
        }

        static Result failure(String error) {
            return new Result(false, error, null, null, null, null);
        }

        static Result success(String lots, String baseUnits, String contracts, String apiAmount) {
            return new Result(true, null, lots, baseUnits, contracts, apiAmount);
        }
    }
}
