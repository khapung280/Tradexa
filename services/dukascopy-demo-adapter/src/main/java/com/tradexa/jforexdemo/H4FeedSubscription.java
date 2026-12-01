package com.tradexa.jforexdemo;

import com.dukascopy.api.IContext;
import com.dukascopy.api.Instrument;
import com.dukascopy.api.OfferSide;
import com.dukascopy.api.Period;
import com.dukascopy.api.feed.IBarFeedListener;

/**
 * EURUSD H4 bid feed. JForex API 2.13.99 callback is
 * {@code IBarFeedListener.onBar(Instrument, Period, OfferSide, IBar)}.
 * H1 stays on {@code IStrategy.onBar}.
 */
public final class H4FeedSubscription {
    private H4FeedSubscription() {}

    public static void subscribe(IContext context, IBarFeedListener listener) {
        context.subscribeToBarsFeed(Instrument.EURUSD, Period.FOUR_HOURS, OfferSide.BID, listener);
    }
}
