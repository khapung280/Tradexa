package com.tradexa.jforexdemo;

import com.dukascopy.api.IAccount;
import com.dukascopy.api.IContext;
import com.dukascopy.api.ICurrency;
import com.dukascopy.api.IOrder;
import com.dukascopy.api.ITick;
import com.dukascopy.api.Instrument;
import com.dukascopy.api.JFException;
import com.dukascopy.api.JFUtils;
import com.dukascopy.api.OfferSide;

import java.util.List;

/**
 * Read-only EURUSD metadata. Trade amounts come from the instrument object.
 * Pip cost uses {@link JFUtils#convertPipToCurrency} and is not a Phase 4 formula.
 */
public final class EurusdFacts {
    public final String symbol;
    public final String instrumentName;
    public final boolean tradable;
    public final String primaryCurrency;
    public final String secondaryCurrency;
    public final double pipValue;
    public final int pipScale;
    public final int tickScale;
    public final double minTradeAmount;
    public final double tradeAmountIncrement;
    public final double maxTradeAmount;
    public final double amountPerContract;
    public final double leverageUse;
    public final Double pipCost;
    public final String pipCostCurrency;
    public final String pipCostStatus;
    public final Double quoteToAccountRate;
    public final Double quoteToAccountBid;
    public final Double quoteToAccountAsk;
    public final String quoteToAccountStatus;
    public final String quoteToAccountSide;
    public final Double usdChfBid;
    public final Double usdChfAsk;
    public final Long usdChfTimestamp;
    public final String exposureStatus;
    public final Integer filledOrderCount;
    public final Integer pendingOrderCount;
    public final Double filledApiAmount;
    public final boolean observedAfterTick;

    private EurusdFacts(
            String symbol,
            String instrumentName,
            boolean tradable,
            String primaryCurrency,
            String secondaryCurrency,
            double pipValue,
            int pipScale,
            int tickScale,
            double minTradeAmount,
            double tradeAmountIncrement,
            double maxTradeAmount,
            double amountPerContract,
            double leverageUse,
            Double pipCost,
            String pipCostCurrency,
            String pipCostStatus,
            Double quoteToAccountRate,
            Double quoteToAccountBid,
            Double quoteToAccountAsk,
            String quoteToAccountStatus,
            String quoteToAccountSide,
            Double usdChfBid,
            Double usdChfAsk,
            Long usdChfTimestamp,
            String exposureStatus,
            Integer filledOrderCount,
            Integer pendingOrderCount,
            Double filledApiAmount,
            boolean observedAfterTick) {
        this.symbol = symbol;
        this.instrumentName = instrumentName;
        this.tradable = tradable;
        this.primaryCurrency = primaryCurrency;
        this.secondaryCurrency = secondaryCurrency;
        this.pipValue = pipValue;
        this.pipScale = pipScale;
        this.tickScale = tickScale;
        this.minTradeAmount = minTradeAmount;
        this.tradeAmountIncrement = tradeAmountIncrement;
        this.maxTradeAmount = maxTradeAmount;
        this.amountPerContract = amountPerContract;
        this.leverageUse = leverageUse;
        this.pipCost = pipCost;
        this.pipCostCurrency = pipCostCurrency;
        this.pipCostStatus = pipCostStatus;
        this.quoteToAccountRate = quoteToAccountRate;
        this.quoteToAccountBid = quoteToAccountBid;
        this.quoteToAccountAsk = quoteToAccountAsk;
        this.quoteToAccountStatus = quoteToAccountStatus;
        this.quoteToAccountSide = quoteToAccountSide;
        this.usdChfBid = usdChfBid;
        this.usdChfAsk = usdChfAsk;
        this.usdChfTimestamp = usdChfTimestamp;
        this.exposureStatus = exposureStatus;
        this.filledOrderCount = filledOrderCount;
        this.pendingOrderCount = pendingOrderCount;
        this.filledApiAmount = filledApiAmount;
        this.observedAfterTick = observedAfterTick;
    }

    public static EurusdFacts readStatic() {
        return fromInstrument(Instrument.EURUSD, null, null, null, null, null, "unavailable", "unavailable", null, null, null, "unavailable", null, null, null, false);
    }

    public static EurusdFacts readConnected(IContext context, ITick usdChfTick, boolean observedAfterTick) {
        Instrument instrument = Instrument.EURUSD;
        Double pipCost = null;
        Double rate = null;
        Double bidRate = null;
        Double askRate = null;
        String pipStatus = "unavailable";
        String rateStatus = "unavailable";
        String currency = null;
        String exposureStatus = "unavailable";
        Integer filledCount = null;
        Integer pendingCount = null;
        Double filledAmount = null;
        try {
            IAccount account = context == null ? null : context.getAccount();
            ICurrency accountCurrency = account == null ? null : account.getAccountCurrency();
            if (accountCurrency != null) {
                currency = accountCurrency.getCurrencyCode();
            }
            JFUtils utils = context == null ? null : context.getUtils();
            ICurrency secondary = instrument.getSecondaryJFCurrency();
            if (utils != null && accountCurrency != null && secondary != null) {
                try {
                    rate = finite(utils.getRate(secondary, accountCurrency));
                    rateStatus = rate == null ? "unavailable" : "available";
                } catch (JFException ex) {
                    rate = null;
                    rateStatus = "unavailable";
                }
                try {
                    bidRate = finite(utils.getRate(secondary, accountCurrency, OfferSide.BID));
                } catch (JFException ex) {
                    bidRate = null;
                }
                try {
                    askRate = finite(utils.getRate(secondary, accountCurrency, OfferSide.ASK));
                } catch (JFException ex) {
                    askRate = null;
                }
                try {
                    pipCost = finite(utils.convertPipToCurrency(instrument, accountCurrency));
                    pipStatus = pipCost == null ? "unavailable" : "available";
                } catch (JFException ex) {
                    pipCost = null;
                    pipStatus = "unavailable";
                }
            }
            Exposure exposure = readExposure(context);
            exposureStatus = exposure.status;
            filledCount = exposure.filledCount;
            pendingCount = exposure.pendingCount;
            filledAmount = exposure.filledAmount;
        } catch (RuntimeException ex) {
            pipStatus = "unavailable";
            rateStatus = "unavailable";
            pipCost = null;
            rate = null;
            bidRate = null;
            askRate = null;
        }
        Double usdBid = usdChfTick == null ? null : finite(usdChfTick.getBid());
        Double usdAsk = usdChfTick == null ? null : finite(usdChfTick.getAsk());
        Long usdTime = usdChfTick == null || usdChfTick.getTime() <= 0L ? null : Long.valueOf(usdChfTick.getTime());
        return fromInstrument(instrument, pipCost, currency, rate, bidRate, askRate, pipStatus, rateStatus, usdBid, usdAsk, usdTime, exposureStatus, filledCount, pendingCount, filledAmount, observedAfterTick);
    }

    private static Exposure readExposure(IContext context) {
        if (context == null || context.getEngine() == null) {
            return Exposure.unavailable();
        }
        try {
            List<IOrder> orders = context.getEngine().getOrders(Instrument.EURUSD);
            int filled = 0;
            int pending = 0;
            double amount = 0d;
            if (orders != null) {
                for (IOrder order : orders) {
                    if (order == null || order.getState() == null) {
                        continue;
                    }
                    if (order.getState() == IOrder.State.FILLED) {
                        filled++;
                        double orderAmount = order.getAmount();
                        if (!Double.isNaN(orderAmount) && !Double.isInfinite(orderAmount) && orderAmount > 0d) {
                            amount += orderAmount;
                        }
                    } else if (order.getState() == IOrder.State.CREATED || order.getState() == IOrder.State.OPENED) {
                        pending++;
                    }
                }
            }
            return new Exposure("available", Integer.valueOf(filled), Integer.valueOf(pending), Double.valueOf(amount));
        } catch (JFException ex) {
            return Exposure.unavailable();
        }
    }

    private static EurusdFacts fromInstrument(
            Instrument instrument,
            Double pipCost,
            String pipCostCurrency,
            Double quoteToAccountRate,
            Double quoteToAccountBid,
            Double quoteToAccountAsk,
            String pipCostStatus,
            String quoteToAccountStatus,
            Double usdChfBid,
            Double usdChfAsk,
            Long usdChfTimestamp,
            String exposureStatus,
            Integer filledOrderCount,
            Integer pendingOrderCount,
            Double filledApiAmount,
            boolean observedAfterTick) {
        String primary = instrument.getPrimaryJFCurrency() == null
                ? null
                : instrument.getPrimaryJFCurrency().getCurrencyCode();
        String secondary = instrument.getSecondaryJFCurrency() == null
                ? null
                : instrument.getSecondaryJFCurrency().getCurrencyCode();
        return new EurusdFacts(
                "EURUSD",
                instrument.getName(),
                instrument.isTradable(),
                primary,
                secondary,
                instrument.getPipValue(),
                instrument.getPipScale(),
                instrument.getTickScale(),
                instrument.getMinTradeAmount(),
                instrument.getTradeAmountIncrement(),
                instrument.getMaxTradeAmount(),
                instrument.getAmountPerContract(),
                instrument.getLeverageUse(),
                pipCost,
                pipCostCurrency,
                pipCostStatus,
                quoteToAccountRate,
                quoteToAccountBid,
                quoteToAccountAsk,
                quoteToAccountStatus,
                "median",
                usdChfBid,
                usdChfAsk,
                usdChfTimestamp,
                exposureStatus,
                filledOrderCount,
                pendingOrderCount,
                filledApiAmount,
                observedAfterTick);
    }

    private static final class Exposure {
        private final String status;
        private final Integer filledCount;
        private final Integer pendingCount;
        private final Double filledAmount;

        private Exposure(String status, Integer filledCount, Integer pendingCount, Double filledAmount) {
            this.status = status;
            this.filledCount = filledCount;
            this.pendingCount = pendingCount;
            this.filledAmount = filledAmount;
        }

        private static Exposure unavailable() {
            return new Exposure("unavailable", null, null, null);
        }
    }

    private static Double finite(double value) {
        if (Double.isNaN(value) || Double.isInfinite(value) || value <= 0d) {
            return null;
        }
        return Double.valueOf(value);
    }
}
