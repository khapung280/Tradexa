package com.tradexa.jforexdemo;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;

public class AccountIdentityTest {
    @Test
    public void usesTheDocumentedAccountIdWithoutRetainingIt() {
        AccountIdentity missing = AccountIdentity.fromRaw(null);
        assertEquals(AccountIdentity.UNAVAILABLE, missing.status);
        assertNull(missing.fingerprint);
        AccountIdentity blank = AccountIdentity.fromRaw("  ");
        assertEquals(AccountIdentity.UNAVAILABLE, blank.status);
        assertNull(blank.fingerprint);

        AccountIdentity present = AccountIdentity.fromRaw("fixture-demo-account");
        assertEquals(AccountIdentity.AVAILABLE, present.status);
        assertEquals("ce461ab5771a92926c130becaced14762986b31bf1ed55b2912e70df9816e971", present.fingerprint);
        assertFalse(present.fingerprint.equals("fixture-demo-account"));
        assertFalse(present.fingerprint.equals("CHF"));
        assertFalse(present.fingerprint.equals("DEMO"));

        AccountSnapshot base = AccountSnapshot.of("DEMO", Boolean.FALSE, "CHF", 10d, 20d, 0d, 100d, 1_700_000_000_000L, 1_700_000_000_000L, 10_000L);
        assertEquals(AccountIdentity.UNAVAILABLE, base.accountIdStatus);
        assertNull(base.accountIdFingerprint);
        AccountSnapshot identified = AccountSnapshot.withAccountId(base, "fixture-demo-account");
        assertEquals(AccountIdentity.AVAILABLE, identified.accountIdStatus);
        assertEquals(present.fingerprint, identified.accountIdFingerprint);
        assertEquals("CHF", identified.currency);
        assertFalse("CHF".equals(identified.accountIdFingerprint));
        AccountSnapshot cleared = AccountSnapshot.withAccountId(identified, null);
        assertEquals(AccountIdentity.UNAVAILABLE, cleared.accountIdStatus);
        assertNull(cleared.accountIdFingerprint);
    }
}
