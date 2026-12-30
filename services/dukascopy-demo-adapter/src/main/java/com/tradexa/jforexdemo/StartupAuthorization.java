package com.tradexa.jforexdemo;

import java.nio.charset.StandardCharsets;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/**
 * Accidental-start gate for the DEMO adapter.
 * A process running as the same Windows user can still forge local files.
 * This check does not claim to stop that.
 */
public final class StartupAuthorization {
    private StartupAuthorization() {}

    public static final class ParentEvidence {
        public final long pid;
        public final String creationFileTime;
        public final String executablePath;
        public final boolean alive;

        public ParentEvidence(long pid, String creationFileTime, String executablePath, boolean alive) {
            this.pid = pid;
            this.creationFileTime = creationFileTime;
            this.executablePath = executablePath;
            this.alive = alive;
        }
    }

    public static String parentAccepted(ParentEvidence parent) {
        if (parent == null || !parent.alive || parent.pid <= 0) {
            return "parent_unavailable";
        }
        if (parent.creationFileTime == null || parent.creationFileTime.length() == 0) {
            return "creation_identity_missing";
        }
        if (!exactNodeExecutable(parent.executablePath)) {
            return "executable_rejected";
        }
        return "parent_verified";
    }

    /** The file name must be node.exe. A suffix such as evilnode.exe is not accepted. */
    static boolean exactNodeExecutable(String path) {
        if (path == null || path.isBlank()) {
            return false;
        }
        try {
            Path file = Path.of(path);
            if (file.getFileName() == null) {
                return false;
            }
            return "node.exe".equalsIgnoreCase(file.normalize().getFileName().toString());
        } catch (InvalidPathException ex) {
            return false;
        }
    }

    public static String decide(ParentEvidence parent, String capability, String expectedHash) {
        String parentDecision = parentAccepted(parent);
        if (!"parent_verified".equals(parentDecision)) {
            return parentDecision;
        }
        if (capability == null || capability.length() == 0 || expectedHash == null || !expectedHash.matches("[0-9a-f]{64}")) {
            return "capability_missing";
        }
        if (!sha256(capability).equals(expectedHash)) {
            return "capability_rejected";
        }
        return "authorized";
    }

    public static String sha256(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder out = new StringBuilder(digest.length * 2);
            for (byte current : digest) {
                out.append(String.format("%02x", Byte.valueOf(current)));
            }
            return out.toString();
        } catch (NoSuchAlgorithmException ex) {
            return "";
        }
    }
}
