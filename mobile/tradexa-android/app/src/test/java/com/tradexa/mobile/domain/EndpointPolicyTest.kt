package com.tradexa.mobile.domain

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class EndpointPolicyTest {
    @Test
    fun rejectsCredentialsWildcardsAndPublicHttp() {
        assertFalse(EndpointPolicy.validate("http://user:secret@203.0.113.10:8787/").accepted)
        assertFalse(EndpointPolicy.validate("http://*.example.com/").accepted)
        assertFalse(EndpointPolicy.validate("http://203.0.113.10:8787/").accepted)
        assertTrue(EndpointPolicy.validate("https://203.0.113.10:8787/").accepted)
        assertTrue(EndpointPolicy.validate("http://127.0.0.1:8787/").accepted)
        assertTrue(EndpointPolicy.validate("http://100.64.1.2:8787/").accepted)
    }
}
