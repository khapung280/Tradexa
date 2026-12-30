package com.tradexa.mobile.domain

import java.net.HttpURLConnection
import java.net.URL

class HttpAgentTransport : AgentTransport {
    override fun post(url: String, authorization: String?, json: String): AgentCall {
        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 8_000
            readTimeout = 8_000
            doOutput = true
            setRequestProperty("content-type", "application/json")
            setRequestProperty("cache-control", "no-store")
            if (authorization != null) setRequestProperty("authorization", authorization)
        }
        return try {
            connection.outputStream.use { it.write(json.toByteArray(Charsets.UTF_8)) }
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val body = stream?.bufferedReader()?.use { it.readText() } ?: ""
            AgentCall(code, body)
        } catch (_: Exception) {
            AgentCall(0, """{"error":"connection_failed"}""")
        } finally {
            connection.disconnect()
        }
    }
}
