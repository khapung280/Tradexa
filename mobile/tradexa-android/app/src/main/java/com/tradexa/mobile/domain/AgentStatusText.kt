package com.tradexa.mobile.domain

object AgentStatusText {
    fun from(body: String): String {
        val trimmed = body.trim()
        if (!trimmed.startsWith("{")) return trimmed
        val status = AgentControllerPolicy.statusLabel(jsonString(trimmed, "status"))
        val mode = if (trimmed.contains("\"continuousMode\":true")) "Continuous mode on" else "Continuous mode off"
        val chatgpt = jsonString(trimmed, "chatgpt") ?: "CHATGPT_HANDOFF_NOT_CONFIGURED"
        val blocker = jsonString(trimmed, "blocker")
        val cursor = jsonString(trimmed, "cursorSdk") ?: "cursor_sdk_unavailable"
        val phase = jsonString(trimmed, "queuePhase") ?: "IDLE"
        val completed = Regex("\"completed\":(\\d+)").find(trimmed)?.groupValues?.get(1) ?: "0"
        val system = if (trimmed.contains("\"systemComplete\":true")) "System complete" else "System incomplete"
        val block = if (blocker.isNullOrEmpty()) "No blocker recorded" else "Blocker: $blocker"
        val privateLink = jsonString(trimmed, "privateLink")
        val link = if (privateLink.isNullOrEmpty()) "" else " Private link: $privateLink."
        val external = jsonString(trimmed, "externalBlocker")
        val setup = if (external.isNullOrEmpty()) "" else " External setup: $external."
        return "$status. $mode. Queue: $phase. Completed tasks: $completed. ChatGPT: $chatgpt. Cursor: $cursor. $block. $system.$link$setup"
    }
}
