package com.tradexa.mobile.ui

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Scaffold
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.compose.ui.Modifier
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.tradexa.mobile.domain.NavigationStatus
import com.tradexa.mobile.domain.ScreenState

@Composable
fun TradexaRoot(model: TradexaViewModel) {
    val owner = androidx.compose.ui.platform.LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_START) model.startForegroundRefresh()
            if (event == Lifecycle.Event.ON_STOP) model.stopForegroundRefresh()
        }
        owner.lifecycle.addObserver(observer)
        onDispose {
            owner.lifecycle.removeObserver(observer)
            model.stopForegroundRefresh()
        }
    }
    val nav = rememberNavController()
    val entry by nav.currentBackStackEntryAsState()
    val wide = androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp >= 700
    val settings by model.settings.collectAsStateSafe()
    val operations by model.operations.collectAsStateSafe()
    val events by model.events.collectAsStateSafe()
    val notice by model.notice.collectAsStateSafe()
    val route = entry?.destination?.route
    val snapshot = when (val state = operations) {
        is ScreenState.Ready -> state.value
        is ScreenState.Stale -> state.value
        else -> null
    }
    val collector = snapshot?.let(NavigationStatus::collectorIndicator)
    val openTab: (String) -> Unit = { tab ->
        nav.navigate(tab) {
            popUpTo(nav.graph.findStartDestination().id) { saveState = true }
            launchSingleTop = true
            restoreState = true
        }
    }
    Scaffold(
        containerColor = TradexaBackground,
        bottomBar = { if (!wide) TradexaBottomBar(route, collector, openTab) },
    ) { padding ->
        Row(Modifier.fillMaxSize().padding(padding)) {
            if (wide) TradexaSideRail(route, collector, openTab)
            NavHost(nav, startDestination = "home", modifier = Modifier.weight(1f)) {
                composable("home") { HomeScreen(operations, model.lastRefreshEpochMs.collectAsStateSafe().value, { id -> nav.navigate("health/$id") }, model::refresh, { nav.navigate("diagnostics") }) { nav.navigate("signals") } }
                composable("health") { HealthScreen(operations) { id -> nav.navigate("health/$id") } }
                composable("health/{id}") { entry -> HealthDetailScreen(entry.arguments?.getString("id") ?: "", operations) }
                composable("candles") {
                    val reminder by model.reminderMessage.collectAsStateSafe()
                    CandlesScreen(operations, settings, reminder, model.lastRefreshEpochMs.collectAsStateSafe().value, model::setReminder)
                }
                composable("collector") {
                    val resume by model.resumeMessage.collectAsStateSafe()
                    CollectorScreen(operations, events, resume, model.savedToken().isNotBlank(), model::submitResume)
                }
                composable("alerts") {
                    val opened by model.openedAlert.collectAsStateSafe()
                    AlertsScreen(events, settings, opened, model::setAlerts)
                }
                composable("diagnostics") {
                    val report by model.diagnostic.collectAsStateSafe()
                    val history by model.incidents.collectAsStateSafe()
                    DiagnosticsScreen(report, history, notice, model::runDiagnostics)
                }
                composable("signals") {
                    val outcome by model.signalOutcome.collectAsStateSafe()
                    val history by model.signalHistory.collectAsStateSafe()
                    SignalScreen(outcome, history, settings.signalAlertsEnabled, model::setSignalAlerts)
                }
                composable("settings") { SettingsScreen({ nav.navigate("setup") }, model::setRefreshSeconds, { nav.navigate("agent") }) { nav.navigate("updates") } }
                composable("agent") { AgentControllerScreen() }
                composable("updates") {
                    val update by model.updateState.collectAsStateSafe()
                    UpdatesScreen(settings, update, model.permissionGranted(), model::setUpdatePreference, model::openUpdates, model::checkForUpdates, model::downloadUpdate, model::installUpdate)
                }
                composable("setup") { SetupScreen(settings, model.savedToken(), notice, model::saveConnection) }
            }
        }
    }
}

@Composable
private fun <T> kotlinx.coroutines.flow.StateFlow<T>.collectAsStateSafe(): androidx.compose.runtime.State<T> = collectAsState()
