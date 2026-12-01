package com.tradexa.jforexdemo;

import com.dukascopy.api.IContext;
import com.dukascopy.api.Instrument;
import com.dukascopy.api.OfferSide;
import com.dukascopy.api.Period;
import com.dukascopy.api.feed.IBarFeedListener;
import org.junit.Test;

import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

public class CallbackBarDedupTest {
    @Test
    public void sameOpenIsAdmittedOnceAcrossCallbackPaths() {
        CallbackBarDedup dedup = new CallbackBarDedup();
        assertTrue(dedup.admit("EURUSD", "H4", "BID", 1_700_000_000_000L));
        assertFalse(dedup.admit("EURUSD", "H4", "BID", 1_700_000_000_000L));
        assertTrue(dedup.admit("EURUSD", "H1", "BID", 1_700_000_000_000L));
        assertTrue(dedup.admit("EURUSD", "H4", "BID", 1_700_003_600_000L));
        assertEquals(
                "EURUSD|H4|BID|1700000000000",
                CallbackBarDedup.key("EURUSD", "H4", "BID", 1_700_000_000_000L));
    }

    @Test
    public void h4SubscriptionUsesTheInstalledBidFeedSignature() {
        final AtomicReference<Object[]> captured = new AtomicReference<Object[]>();
        IContext context = (IContext) Proxy.newProxyInstance(
                IContext.class.getClassLoader(),
                new Class<?>[] { IContext.class },
                (proxy, method, args) -> {
                    if ("subscribeToBarsFeed".equals(method.getName()) && args != null && args.length == 4) {
                        captured.set(args);
                    }
                    return null;
                });
        IBarFeedListener listener = new IBarFeedListener() {
            @Override
            public void onBar(Instrument instrument, Period period, OfferSide offerSide, com.dukascopy.api.IBar bar) {
            }
        };
        H4FeedSubscription.subscribe(context, listener);
        Object[] args = captured.get();
        assertEquals(Instrument.EURUSD, args[0]);
        assertEquals(Period.FOUR_HOURS, args[1]);
        assertEquals(OfferSide.BID, args[2]);
        assertSame(listener, args[3]);
    }

    @Test
    public void readOnlySessionSubscribesH4AndDoesNotRepairWithHistory() throws Exception {
        String source = new String(Files.readAllBytes(Path.of(
                "src/main/java/com/tradexa/jforexdemo/JforexReadOnlySession.java")), StandardCharsets.UTF_8);
        assertTrue(source.contains("H4FeedSubscription.subscribe"));
        assertTrue(source.contains("not_used_for_demo_signal_series"));
        assertTrue(source.contains("h4_on_bar_not_strategy_origin"));
        assertTrue(source.contains("CallbackBarDedup.ORIGIN_BAR_FEED.equals(origin)"));
        assertFalse(source.contains("ORIGIN_ON_BAR.equals(origin) || CallbackBarDedup.ORIGIN_BAR_FEED.equals(origin)"));
        assertFalse(source.contains("ClosedBarBackfill"));
    }
}
