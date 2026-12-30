package com.tradexa.jforexdemo;

import org.junit.Test;

import static org.junit.Assert.assertEquals;

public class StartupAuthorizationTest {
    @Test
    public void rejectsAMissingOrMismatchedCapabilityBeforeAnyConnectionDecision() {
        StartupAuthorization.ParentEvidence parent = new StartupAuthorization.ParentEvidence(
                100L, "100", "C:\\Program Files\\nodejs\\node.exe", true);
        String expected = StartupAuthorization.sha256("one-time");
        assertEquals("authorized", StartupAuthorization.decide(parent, "one-time", expected));
        assertEquals("capability_rejected", StartupAuthorization.decide(parent, "other", expected));
        assertEquals("capability_missing", StartupAuthorization.decide(parent, null, expected));
        assertEquals("parent_unavailable", StartupAuthorization.decide(
                new StartupAuthorization.ParentEvidence(100L, "100", "C:\\Program Files\\nodejs\\node.exe", false),
                "one-time", expected));
        assertEquals("creation_identity_missing", StartupAuthorization.decide(
                new StartupAuthorization.ParentEvidence(100L, "", "C:\\Program Files\\nodejs\\node.exe", true),
                "one-time", expected));
        assertEquals("executable_rejected", StartupAuthorization.decide(
                new StartupAuthorization.ParentEvidence(100L, "100", "C:\\Windows\\System32\\cmd.exe", true),
                "one-time", expected));
        assertEquals("executable_rejected", StartupAuthorization.parentAccepted(
                new StartupAuthorization.ParentEvidence(100L, "100", "C:\\Program Files\\nodejs\\evilnode.exe", true)));
        assertEquals("executable_rejected", StartupAuthorization.parentAccepted(
                new StartupAuthorization.ParentEvidence(100L, "100", "C:\\Program Files\\nodejs\\node.exe.bak", true)));
        assertEquals("executable_rejected", StartupAuthorization.parentAccepted(
                new StartupAuthorization.ParentEvidence(100L, "100", "", true)));
        assertEquals("executable_rejected", StartupAuthorization.parentAccepted(
                new StartupAuthorization.ParentEvidence(100L, "100", "C:\\bad\u0000path\\node.exe", true)));
        assertEquals("parent_verified", StartupAuthorization.parentAccepted(
                new StartupAuthorization.ParentEvidence(100L, "100", "C:\\Program Files\\nodejs\\NODE.EXE", true)));
    }
}
