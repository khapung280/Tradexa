package com.tradexa.mobile.domain

object DiagnosticExport {
    fun json(report: DiagnosticReport, incidents: List<StoredIncident>): String = redact(build(report, incidents, json = true))

    fun text(report: DiagnosticReport, incidents: List<StoredIncident>): String = redact(build(report, incidents, json = false))

    fun redact(value: String): String {
        var text = value
        text = text.replace(Regex("-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]*?-----END [A-Z ]*PRIVATE KEY-----"), "[redacted private key]")
        text = text.replace(Regex("(?i)bearer\\s+[A-Za-z0-9._\\-]+"), "Bearer [redacted]")
        text = text.replace(Regex("(?i)(authorization|token|password|passwd|secret|private_key|client_secret|api_key)\\s*[:=]\\s*[^\\s,;\"']+"), "$1=[redacted]")
        text = text.replace(Regex("tskey-[A-Za-z0-9_\\-]+"), "[redacted tailscale key]")
        text = text.replace(Regex("(?i)[A-Z0-9._%+\\-]+@[A-Z0-9.\\-]+\\.[A-Z]{2,}"), "[redacted email]")
        text = text.replace(Regex("(?m)^([A-Z0-9_]+)=(.*)$"), "$1=[redacted]")
        return text
    }

    private fun build(report: DiagnosticReport, incidents: List<StoredIncident>, json: Boolean): String {
        if (json) {
            val findings = report.findings.joinToString(",") { finding ->
                """{"id":${quote(finding.id)},"component":${quote(finding.component)},"level":${quote(finding.level.name)},"happened":${quote(finding.happened)},"at":${quote(finding.at)},"recoveryPossible":${finding.recoveryPossible},"maintenanceRequired":${finding.maintenanceRequired},"approvalRequired":${finding.approvalRequired},"verified":${quote(finding.verified)},"possibleCause":${quote(finding.possibleCause)},"nextCheck":${quote(finding.nextCheck)}}"""
            }
            val history = incidents.joinToString(",") { incident ->
                """{"identity":${quote(incident.identity)},"kind":${quote(incident.kind)},"component":${quote(incident.component)},"at":${quote(incident.at)},"summary":${quote(incident.summary)},"recordedAtMs":${incident.recordedAtMs}}"""
            }
            return """{"schema":"tradexa.diagnostic.v1","source":${quote(report.source)},"readAtMs":${report.readAtMs},"offline":${report.offline},"findings":[$findings],"incidents":[$history]}"""
        }
        return buildString {
            appendLine("Tradexa diagnostic report")
            appendLine("Source: ${report.source}")
            appendLine("Read at: ${report.readAtMs ?: "not returned"}")
            appendLine("Offline: ${report.offline}")
            appendLine("This report was not uploaded.")
            report.findings.forEach { finding ->
                appendLine()
                appendLine("${finding.component}: ${finding.level}")
                appendLine("What happened: ${finding.happened}")
                appendLine("When: ${finding.at ?: "not returned"}")
                appendLine("Verified: ${finding.verified}")
                appendLine("Possible cause: ${finding.possibleCause}")
                appendLine("Next check: ${finding.nextCheck}")
                appendLine("Recovery possible: ${finding.recoveryPossible ?: "not confirmed"}")
                appendLine("Maintenance required: ${finding.maintenanceRequired ?: "not confirmed"}")
                appendLine("Approval required: ${finding.approvalRequired ?: "not confirmed"}")
            }
            appendLine()
            appendLine("Incident history")
            if (incidents.isEmpty()) appendLine("No stored incidents.")
            incidents.forEach { appendLine("${it.recordedAtMs} ${it.kind} ${it.component}: ${it.summary}") }
        }
    }

    private fun quote(value: String?): String = if (value == null) "null" else "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""
}
