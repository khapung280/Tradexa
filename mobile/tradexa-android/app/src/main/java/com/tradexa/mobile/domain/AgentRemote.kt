package com.tradexa.mobile.domain

data class AgentCall(val code: Int, val body: String)

fun interface AgentTransport {
    fun post(url: String, authorization: String?, json: String): AgentCall
}

interface AgentCredentialVault {
    fun read(): String?
    fun save(token: String)
    fun clear()
}

class MemoryAgentVault : AgentCredentialVault {
    private var token: String? = null
    override fun read(): String? = token
    override fun save(token: String) { this.token = token }
    override fun clear() { token = null }
}

class AgentRemote(private val baseUrl: String, private val transport: AgentTransport, private val vault: AgentCredentialVault) {
    fun pair(code: String): String {
        if (!EndpointPolicy.validate(baseUrl).accepted) return "The controller URL was rejected."
        val response = transport.post(endpoint(), null, """{"pairingCode":"$code"}""")
        val token = jsonString(response.body, "deviceToken")
        if (response.code != 200 || token == null) return errorText(response)
        vault.save(token)
        return "Paired."
    }

    fun status(): String = authorized("status")
    fun report(): String = authorized("report")
    fun pause(): String = authorized("pause")

    fun continueTask(): String {
        val prepared = authorized("prepare_continue")
        val token = jsonString(prepared, "continuationToken") ?: return prepared
        val response = transport.post(endpoint(), bearer(), """{"action":"continue","continuationToken":"$token"}""")
        return if (response.code == 200) response.body else errorText(response)
    }

    fun registerPush(pushToken: String): String {
        if (pushToken.length < 20) return "Push status NOT_CONFIGURED."
        val response = transport.post(endpoint(), bearer(), """{"action":"register_push","pushToken":"$pushToken"}""")
        return if (response.code == 200) "Push registered." else errorText(response)
    }

    fun revoke(): String {
        val response = transport.post(endpoint(), bearer(), """{"action":"revoke"}""")
        vault.clear()
        return if (response.code == 200) "Device revoked." else errorText(response)
    }

    private fun authorized(action: String): String {
        if (vault.read() == null) return "This device is not paired."
        val response = transport.post(endpoint(), bearer(), """{"action":"$action"}""")
        return if (response.code == 200) response.body else errorText(response)
    }

    private fun bearer(): String? = vault.read()?.let { "Bearer $it" }

    private fun endpoint(): String = EndpointPolicy.normalized(baseUrl).trimEnd('/') + "/agent"

    private fun errorText(response: AgentCall): String {
        val error = jsonString(response.body, "error")
        return when (error) {
            "device_rejected" -> "This device is not paired."
            "peer_rejected" -> "The controller rejected this network."
            "continuation_rejected" -> "The continue token expired or was already used."
            "duplicate_rejected" -> "A task is already running."
            "checkpoint_rejected" -> "The repository changed since the checkpoint."
            "pairing_rejected" -> "The pairing code was rejected."
            "pairing_limited" -> "Too many pairing attempts. Wait and try again."
            "pairing_busy" -> "Pairing is already in progress."
            "device_limited" -> "Too many attempts. Wait and try again."
            else -> error ?: "The controller returned ${response.code}."
        }
    }
}

internal fun jsonString(body: String, key: String): String? {
    val pattern = Regex(""""$key"\s*:\s*"([^"]*)"""")
    return pattern.find(body)?.groupValues?.get(1)
}
