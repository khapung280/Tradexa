package com.tradexa.mobile.domain

enum class CollectorIndicator { HEALTHY, WARNING, FAILURE }

object NavigationStatus {
    val phoneTabs = listOf("health", "candles", "collector", "alerts", "settings")

    fun tabSelected(currentRoute: String?, tab: String): Boolean {
        val route = currentRoute ?: return false
        return when (tab) {
            "health" -> route == "health" || route.startsWith("health/")
            "settings" -> route == "settings" || route == "updates" || route == "setup"
            else -> route == tab
        }
    }

    fun collectorIndicator(snapshot: OperationsSnapshot): CollectorIndicator {
        val report = HealthClassifier.fromSnapshot(snapshot)
        if (report.collectionActive && report.continuityValid) return CollectorIndicator.HEALTHY
        if (snapshot.collectorProcess == "stopped" || snapshot.collectionHealth == "CONTINUITY_FAILURE") return CollectorIndicator.FAILURE
        return CollectorIndicator.WARNING
    }
}
