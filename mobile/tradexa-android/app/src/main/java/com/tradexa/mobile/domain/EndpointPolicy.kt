package com.tradexa.mobile.domain

import java.net.URI

data class EndpointDecision(val accepted: Boolean, val message: String)

object EndpointPolicy {
    fun validate(raw: String): EndpointDecision {
        val text = raw.trim()
        if (text.isEmpty()) {
            return EndpointDecision(false, "Enter the Tradexa base URL.")
        }
        val uri = try {
            URI(text)
        } catch (_: Exception) {
            return EndpointDecision(false, "The base URL is not valid.")
        }
        if (!uri.userInfo.isNullOrEmpty()) {
            return EndpointDecision(false, "The URL must not contain a username or password.")
        }
        val scheme = uri.scheme?.lowercase()
        val host = uri.host?.lowercase()?.removePrefix("[")?.removeSuffix("]")
        if (scheme != "https" && scheme != "http") {
            return EndpointDecision(false, "Use an http or https URL.")
        }
        if (host.isNullOrBlank() || host.contains('*')) {
            return EndpointDecision(false, "The host must be one exact name or address.")
        }
        if (scheme == "http" && !isLoopback(host) && !isPrivateAddress(host)) {
            return EndpointDecision(false, "Cleartext HTTP is limited to loopback and private addresses.")
        }
        return EndpointDecision(true, "URL accepted. The dashboard still enforces its own peer and host checks.")
    }

    fun normalized(raw: String): String {
        val trimmed = raw.trim()
        return if (trimmed.endsWith("/")) trimmed else "$trimmed/"
    }

    private fun isLoopback(host: String): Boolean = host == "localhost" || host == "127.0.0.1" || host == "::1"

    private fun isPrivateAddress(host: String): Boolean {
        val parts = host.split('.')
        if (parts.size != 4 || parts.any { it.toIntOrNull() == null || it.toInt() !in 0..255 }) return false
        val first = parts[0].toInt()
        val second = parts[1].toInt()
        return first == 10 || first == 127 || (first == 192 && second == 168) || (first == 172 && second in 16..31) || (first == 100 && second in 64..127)
    }
}
