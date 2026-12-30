package com.tradexa.mobile.domain

data class AgentCommand(val action: String, val continuationToken: String?)

object AgentControllerPolicy {
    fun command(action: String, continuationToken: String? = null): AgentCommand? {
        if (action != "status" && action != "report" && action != "pause" && action != "continue") return null
        if (action == "continue" && (continuationToken == null || continuationToken.length != 64)) return null
        return AgentCommand(action, if (action == "continue") continuationToken else null)
    }

    fun statusLabel(status: String?): String = when (status) {
        "running" -> "Running"
        "paused" -> "Paused"
        "blocked" -> "Needs a decision"
        "finished" -> "Finished"
        "idle" -> "Idle"
        else -> "Unavailable"
    }
}
