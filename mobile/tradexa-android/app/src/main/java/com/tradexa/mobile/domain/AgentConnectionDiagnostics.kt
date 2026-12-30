package com.tradexa.mobile.domain

object AgentConnectionDiagnostics {
    fun state(
        privateUrlConfigured: Boolean,
        pcOnline: Boolean?,
        phoneOnline: Boolean?,
        controllerReachable: Boolean?,
        paired: Boolean,
        revoked: Boolean,
        authenticated: Boolean,
        liveTestCompleted: Boolean,
    ): String {
        if (!privateUrlConfigured) return "PRIVATE_URL_NOT_CONFIGURED"
        if (pcOnline == false) return "PC_TAILSCALE_OFFLINE"
        if (phoneOnline == false) return "PHONE_TAILSCALE_OFFLINE"
        if (controllerReachable == false) return "CONTROLLER_NOT_RUNNING"
        if (revoked) return "DEVICE_REVOKED"
        if (!paired) return "PAIRING_REQUIRED"
        if (!authenticated) return "AUTHENTICATION_REQUIRED"
        if (phoneOnline == null || !liveTestCompleted) return "PHONE_TAILSCALE_LIVE_TEST_PENDING"
        return "CONNECTED"
    }

    fun checklist(): String = """
        Confirm this PC is online on Tailscale.
        Confirm the Android phone is online on Tailscale. The PC being online does not mean the phone is online.
        Enter the private controller URL. Do not use a public address.
        Pair once, then check status, pause, and continue.
        Revoke and confirm the old credential is rejected.
    """.trimIndent()
}
