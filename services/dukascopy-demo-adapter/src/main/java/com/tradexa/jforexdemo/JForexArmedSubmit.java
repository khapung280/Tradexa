package com.tradexa.jforexdemo;

import com.dukascopy.api.IEngine;
import com.dukascopy.api.Instrument;
import com.dukascopy.api.JFException;

/**
 * The only class that names the JForex submit method.
 * It returns before that call while executionReachable() is false.
 * Nothing in the read-only adapter constructs this class.
 */
public final class JForexArmedSubmit implements GuardedDemoExecution.AuthorizedOrderSink {
    private final IEngine engine;

    public JForexArmedSubmit(IEngine engine) {
        this.engine = engine;
    }

    @Override
    public void place(GuardedDemoExecution.PreparedOrder order) throws JFException {
        if (!GuardedDemoExecution.executionReachable()) {
            return;
        }
        if (engine == null || order == null || GuardedDemoExecution.rejection(order) != null) {
            return;
        }
        IEngine.OrderCommand command = "SELL".equals(order.direction) ? IEngine.OrderCommand.SELL : IEngine.OrderCommand.BUY;
        // Eight-argument form: label, instrument, command, amount, price, slippage, stop, target.
        // Price 0 asks the API for the latest market price. Slippage is the explicit pip value.
        // Stop and target travel with this call. Zero would remove protection, so the gate rejects it.
        engine.submitOrder(order.label, Instrument.EURUSD, command, Double.parseDouble(order.apiAmount), 0d, order.slippagePips, order.stopLossPrice, order.takeProfitPrice);
    }
}
