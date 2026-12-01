package com.tradexa.jforexdemo;

import com.dukascopy.api.JFException;

/**
 * Last gate in front of a future DEMO order.
 * executionReachable() is false, so this class cannot submit during this stage.
 */
public final class GuardedDemoExecution {
    private GuardedDemoExecution() {}

    public static boolean executionReachable() {
        return false;
    }

    public static boolean executionAvailable() {
        return false;
    }

    public static boolean liveTradingEnabled() {
        return false;
    }

    public static boolean manualDemoExecutionEnabled() {
        return false;
    }

    public interface AuthorizedOrderSink {
        void place(PreparedOrder order) throws JFException;
    }

    public static final class PreparedOrder {
        public final String endpoint;
        public final String accountType;
        public final Boolean globalAccount;
        public final String accountCurrency;
        public final String accountState;
        public final String symbol;
        public final String direction;
        public final String baseUnits;
        public final String apiAmount;
        public final Double entryBid;
        public final Double entryAsk;
        public final Double stopLossPrice;
        public final Double takeProfitPrice;
        public final Double slippagePips;
        public final String authorizationId;
        public final String label;
        public final Boolean policyAccepted;
        public final Boolean previewFresh;
        public final Boolean authorizationConsumed;

        public PreparedOrder(
                String endpoint,
                String accountType,
                Boolean globalAccount,
                String accountCurrency,
                String accountState,
                String symbol,
                String direction,
                String baseUnits,
                String apiAmount,
                Double entryBid,
                Double entryAsk,
                Double stopLossPrice,
                Double takeProfitPrice,
                Double slippagePips,
                String authorizationId,
                String label,
                Boolean policyAccepted,
                Boolean previewFresh,
                Boolean authorizationConsumed) {
            this.endpoint = endpoint;
            this.accountType = accountType;
            this.globalAccount = globalAccount;
            this.accountCurrency = accountCurrency;
            this.accountState = accountState;
            this.symbol = symbol;
            this.direction = direction;
            this.baseUnits = baseUnits;
            this.apiAmount = apiAmount;
            this.entryBid = entryBid;
            this.entryAsk = entryAsk;
            this.stopLossPrice = stopLossPrice;
            this.takeProfitPrice = takeProfitPrice;
            this.slippagePips = slippagePips;
            this.authorizationId = authorizationId;
            this.label = label;
            this.policyAccepted = policyAccepted;
            this.previewFresh = previewFresh;
            this.authorizationConsumed = authorizationConsumed;
        }
    }

    public static String request(PreparedOrder order, AuthorizedOrderSink sink) {
        String rejection = rejection(order);
        if (rejection != null) {
            return rejection;
        }
        if (!executionReachable() || !executionAvailable() || !manualDemoExecutionEnabled() || liveTradingEnabled()) {
            return "execution_not_armed";
        }
        if (sink == null) {
            return "execution_not_armed";
        }
        try {
            sink.place(order);
        } catch (JFException ex) {
            return "submit_failed";
        }
        return "submitted";
    }

    static String rejection(PreparedOrder order) {
        if (order == null) {
            return "order_missing";
        }
        if (!DemoConfig.DEMO_JNLP.equals(order.endpoint)) {
            return "endpoint_rejected";
        }
        if ("LIVE".equals(order.accountType)) {
            return "live_rejected";
        }
        if ("TEST".equals(order.accountType)) {
            return "test_rejected";
        }
        if (!AccountTypeGate.accepted(order.accountType)) {
            return "account_type_unverified";
        }
        if (!Boolean.FALSE.equals(order.globalAccount)) {
            return "global_account_rejected";
        }
        if (!"CHF".equals(order.accountCurrency)) {
            return "account_currency_mismatch";
        }
        if (!"OK".equals(order.accountState)) {
            return "account_state_rejected";
        }
        if (!"EURUSD".equals(order.symbol)) {
            return "wrong_instrument";
        }
        if (!"BUY".equals(order.direction) && !"SELL".equals(order.direction)) {
            return "direction_missing";
        }
        if (!"1000".equals(order.baseUnits) || !"0.001".equals(order.apiAmount)) {
            return "invalid_amount";
        }
        if (order.slippagePips == null || !Double.isFinite(order.slippagePips) || order.slippagePips < 0d) {
            return "slippage_rejected";
        }
        if (!onGrid(order.entryBid) || !onGrid(order.entryAsk) || order.entryBid > order.entryAsk) {
            return "invalid_entry_quote";
        }
        if (!onGrid(order.stopLossPrice) || !onGrid(order.takeProfitPrice)) {
            return "invalid_stop_or_target";
        }
        if ("BUY".equals(order.direction) && !(order.stopLossPrice < order.entryAsk && order.takeProfitPrice > order.entryAsk)) {
            return "stop_or_target_wrong_side";
        }
        if ("SELL".equals(order.direction) && !(order.stopLossPrice > order.entryBid && order.takeProfitPrice < order.entryBid)) {
            return "stop_or_target_wrong_side";
        }
        if (order.authorizationId == null || order.authorizationId.trim().length() == 0) {
            return "authorization_missing";
        }
        if (order.label == null || !order.label.matches("[A-Za-z0-9_]{1,256}")) {
            return "invalid_label";
        }
        if (!Boolean.TRUE.equals(order.policyAccepted)) {
            return "policy_rejected";
        }
        if (!Boolean.TRUE.equals(order.previewFresh)) {
            return "preview_missing";
        }
        if (!Boolean.TRUE.equals(order.authorizationConsumed)) {
            return "authorization_not_consumed";
        }
        return null;
    }

    private static boolean onGrid(Double price) {
        if (price == null || !Double.isFinite(price) || price <= 0d) {
            return false;
        }
        double ticks = price / 0.00001d;
        return Math.abs(ticks - Math.round(ticks)) < 0.000001d;
    }
}
