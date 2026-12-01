package com.tradexa.jforexdemo;

import org.junit.Test;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class UsdChfSnapshotGateTest {
    @Test
    public void eachNewerTickIsPublishedAndOlderTicksAreNot() {
        UsdChfSnapshotGate gate = new UsdChfSnapshotGate();
        assertTrue(gate.accept(1_000L));
        assertTrue(gate.accept(2_000L));
        assertTrue(gate.accept(3_000L));
        assertFalse(gate.accept(3_000L));
        assertFalse(gate.accept(2_500L));
        assertFalse(gate.accept(0L));
        assertFalse(gate.accept(-1L));
    }

    @Test
    public void anInitialObservationIsNotPublishedAgain() {
        UsdChfSnapshotGate gate = new UsdChfSnapshotGate();
        gate.observe(1_500L);
        assertFalse(gate.accept(1_500L));
        assertFalse(gate.accept(1_499L));
        assertTrue(gate.accept(1_501L));
    }

    @Test
    public void aLaterObservationDoesNotMoveBackward() {
        UsdChfSnapshotGate gate = new UsdChfSnapshotGate();
        assertTrue(gate.accept(5_000L));
        gate.observe(4_000L);
        assertFalse(gate.accept(4_500L));
        assertTrue(gate.accept(5_001L));
    }
}
