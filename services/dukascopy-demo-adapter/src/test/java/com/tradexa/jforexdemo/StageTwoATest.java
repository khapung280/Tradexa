package com.tradexa.jforexdemo;

import com.dukascopy.api.JFException;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;

public class StageTwoATest {
    @Test
    public void armedSubmitStaysUnreachable() throws JFException {
        assertFalse(GuardedDemoExecution.executionReachable());
        assertFalse(GuardedDemoExecution.executionAvailable());
        assertFalse(GuardedDemoExecution.liveTradingEnabled());
        assertFalse(GuardedDemoExecution.manualDemoExecutionEnabled());
        RecordingSink sink = new RecordingSink();
        assertEquals("execution_not_armed", GuardedDemoExecution.request(valid("DEMO"), sink));
        assertEquals(0, sink.calls);
        new JForexArmedSubmit(null).place(valid("DEMO"));
    }

    @Test
    public void rejectsLiveTestUnknownEndpointAmountSlippageAndMissingAuthorization() {
        RecordingSink sink = new RecordingSink();
        assertEquals("live_rejected", GuardedDemoExecution.request(valid("LIVE"), sink));
        assertEquals("test_rejected", GuardedDemoExecution.request(valid("TEST"), sink));
        assertEquals("account_type_unverified", GuardedDemoExecution.request(valid(null), sink));
        assertEquals("account_type_unverified", GuardedDemoExecution.request(valid("UNKNOWN"), sink));
        GuardedDemoExecution.PreparedOrder endpoint = valid("DEMO");
        endpoint = replaceEndpoint(endpoint, "http://example.invalid/not-demo");
        assertEquals("endpoint_rejected", GuardedDemoExecution.request(endpoint, sink));
        assertEquals("invalid_amount", GuardedDemoExecution.request(replaceAmount(valid("DEMO"), "0.01"), sink));
        assertEquals("slippage_rejected", GuardedDemoExecution.request(replaceSlippage(valid("DEMO"), Double.NaN), sink));
        assertEquals("slippage_rejected", GuardedDemoExecution.request(replaceSlippage(valid("DEMO"), Double.POSITIVE_INFINITY), sink));
        assertEquals("slippage_rejected", GuardedDemoExecution.request(replaceSlippage(valid("DEMO"), -1d), sink));
        assertEquals("authorization_missing", GuardedDemoExecution.request(replaceAuthorization(valid("DEMO"), " "), sink));
        assertEquals("global_account_rejected", GuardedDemoExecution.request(replaceGlobal(valid("DEMO"), Boolean.TRUE), sink));
        assertEquals(0, sink.calls);
    }

    private static GuardedDemoExecution.PreparedOrder valid(String accountType) {
        return new GuardedDemoExecution.PreparedOrder(
                DemoConfig.DEMO_JNLP,
                accountType,
                Boolean.FALSE,
                "CHF",
                "OK",
                "EURUSD",
                "BUY",
                "1000",
                "0.001",
                1.0998d,
                1.1d,
                1.095d,
                1.11d,
                1d,
                "auth-once",
                "TXDEMO1",
                Boolean.TRUE,
                Boolean.TRUE,
                Boolean.TRUE);
    }

    private static GuardedDemoExecution.PreparedOrder replaceEndpoint(GuardedDemoExecution.PreparedOrder order, String endpoint) {
        return copy(order, order.accountType, order.globalAccount, order.apiAmount, order.slippagePips, order.authorizationId, endpoint);
    }

    private static GuardedDemoExecution.PreparedOrder replaceAmount(GuardedDemoExecution.PreparedOrder order, String apiAmount) {
        return copy(order, order.accountType, order.globalAccount, apiAmount, order.slippagePips, order.authorizationId, order.endpoint);
    }

    private static GuardedDemoExecution.PreparedOrder replaceSlippage(GuardedDemoExecution.PreparedOrder order, Double slippage) {
        return copy(order, order.accountType, order.globalAccount, order.apiAmount, slippage, order.authorizationId, order.endpoint);
    }

    private static GuardedDemoExecution.PreparedOrder replaceAuthorization(GuardedDemoExecution.PreparedOrder order, String authorizationId) {
        return copy(order, order.accountType, order.globalAccount, order.apiAmount, order.slippagePips, authorizationId, order.endpoint);
    }

    private static GuardedDemoExecution.PreparedOrder replaceGlobal(GuardedDemoExecution.PreparedOrder order, Boolean globalAccount) {
        return copy(order, order.accountType, globalAccount, order.apiAmount, order.slippagePips, order.authorizationId, order.endpoint);
    }

    private static GuardedDemoExecution.PreparedOrder copy(
            GuardedDemoExecution.PreparedOrder order,
            String accountType,
            Boolean globalAccount,
            String apiAmount,
            Double slippage,
            String authorizationId,
            String endpoint) {
        return new GuardedDemoExecution.PreparedOrder(
                endpoint,
                accountType,
                globalAccount,
                order.accountCurrency,
                order.accountState,
                order.symbol,
                order.direction,
                order.baseUnits,
                apiAmount,
                order.entryBid,
                order.entryAsk,
                order.stopLossPrice,
                order.takeProfitPrice,
                slippage,
                authorizationId,
                order.label,
                order.policyAccepted,
                order.previewFresh,
                order.authorizationConsumed);
    }

    private static final class RecordingSink implements GuardedDemoExecution.AuthorizedOrderSink {
        private int calls;

        @Override
        public void place(GuardedDemoExecution.PreparedOrder order) {
            calls++;
        }
    }
}
