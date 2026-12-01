package com.tradexa.jforexdemo;

import org.junit.Assert;
import org.junit.Test;

public class ClosedBarRoutingTest {
    @Test
    public void irrelevantCallsAreNotMissingBidBars() {
        Assert.assertEquals(ClosedBarRouting.IRRELEVANT, ClosedBarRouting.route(false, true, false));
        Assert.assertEquals(ClosedBarRouting.IRRELEVANT, ClosedBarRouting.route(true, false, false));
        Assert.assertEquals(ClosedBarRouting.IRRELEVANT, ClosedBarRouting.route(false, false, true));
    }

    @Test
    public void targetPeriodWithoutBidIsSeparateFromAnAcceptedBar() {
        Assert.assertEquals(ClosedBarRouting.MISSING_BID, ClosedBarRouting.route(true, true, false));
        Assert.assertEquals(ClosedBarRouting.TARGET, ClosedBarRouting.route(true, true, true));
    }
}
