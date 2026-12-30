package com.tradexa.mobile.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CandlestickChart
import androidx.compose.material.icons.outlined.Dns
import androidx.compose.material.icons.outlined.HealthAndSafety
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.MonitorHeart
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.automirrored.outlined.ShowChart
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.tradexa.mobile.domain.CollectorIndicator
import com.tradexa.mobile.domain.NavigationStatus

private data class NavDestination(val route: String, val label: String, val icon: ImageVector)

private val phoneDestinations = listOf(
    NavDestination("health", "Health", Icons.Outlined.MonitorHeart),
    NavDestination("candles", "Candles", Icons.Outlined.CandlestickChart),
    NavDestination("collector", "Collector", Icons.Outlined.Dns),
    NavDestination("alerts", "Alerts", Icons.Outlined.Notifications),
    NavDestination("settings", "Settings", Icons.Outlined.Settings),
)

private val railDestinations = listOf(
    NavDestination("home", "Home", Icons.Outlined.Home),
    NavDestination("health", "Health", Icons.Outlined.MonitorHeart),
    NavDestination("candles", "Candles", Icons.Outlined.CandlestickChart),
    NavDestination("collector", "Collector", Icons.Outlined.Dns),
    NavDestination("alerts", "Alerts", Icons.Outlined.Notifications),
    NavDestination("diagnostics", "Diagnostics", Icons.Outlined.HealthAndSafety),
    NavDestination("signals", "Signals", Icons.AutoMirrored.Outlined.ShowChart),
    NavDestination("settings", "Settings", Icons.Outlined.Settings),
)

@Composable
fun TradexaBottomBar(route: String?, collector: CollectorIndicator?, onSelect: (String) -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp))
            .background(TradexaCard)
            .navigationBarsPadding(),
    ) {
        Box(Modifier.fillMaxWidth().heightIn(min = 1.dp).background(TradexaBorder))
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.SpaceEvenly,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            phoneDestinations.forEach { destination ->
                TradexaNavItem(
                    destination = destination,
                    selected = NavigationStatus.tabSelected(route, destination.route),
                    collector = if (destination.route == "collector") collector else null,
                    modifier = Modifier.weight(1f),
                    onSelect = onSelect,
                )
            }
        }
    }
}

@Composable
fun TradexaSideRail(route: String?, collector: CollectorIndicator?, onSelect: (String) -> Unit) {
    Row {
        NavigationRail(modifier = Modifier.width(112.dp).fillMaxHeight(), containerColor = TradexaCard, windowInsets = WindowInsets(0, 0, 0, 0)) {
            railDestinations.forEach { destination ->
                TradexaNavItem(
                    destination = destination,
                    selected = NavigationStatus.tabSelected(route, destination.route),
                    collector = if (destination.route == "collector") collector else null,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 2.dp),
                    onSelect = onSelect,
                )
            }
        }
        VerticalDivider(color = TradexaBorder)
    }
}

@Composable
private fun TradexaNavItem(
    destination: NavDestination,
    selected: Boolean,
    collector: CollectorIndicator?,
    modifier: Modifier,
    onSelect: (String) -> Unit,
) {
    val tint by animateColorAsState(if (selected) TradexaAccent else TradexaMuted, tween(180), label = "nav-tint")
    val plate by animateColorAsState(if (selected) TradexaElevated else Color.Transparent, tween(180), label = "nav-plate")
    val description = when (collector) {
        CollectorIndicator.HEALTHY -> "${destination.label}, collection confirmed"
        CollectorIndicator.WARNING -> "${destination.label}, status needs attention"
        CollectorIndicator.FAILURE -> "${destination.label}, collection failure"
        null -> destination.label
    }
    Box(
        modifier
            .heightIn(min = 56.dp)
            .clickable(role = Role.Tab, onClickLabel = destination.label) { onSelect(destination.route) }
            .semantics { this.selected = selected }
            .padding(horizontal = 2.dp, vertical = 4.dp),
    ) {
        Box(Modifier.matchParentSize().clip(RoundedCornerShape(16.dp)).background(plate))
        Column(
            Modifier.fillMaxWidth().align(Alignment.Center).padding(vertical = 4.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            Box {
                Icon(destination.icon, contentDescription = description, tint = tint, modifier = Modifier.size(22.dp))
                if (collector != null) {
                    Box(
                        Modifier
                            .align(Alignment.TopEnd)
                            .size(7.dp)
                            .clip(CircleShape)
                            .background(collectorColor(collector)),
                    )
                }
            }
            Text(
                destination.label,
                color = tint,
                textAlign = TextAlign.Center,
                softWrap = false,
                style = androidx.compose.material3.MaterialTheme.typography.labelMedium,
            )
        }
    }
}

private fun collectorColor(indicator: CollectorIndicator): Color = when (indicator) {
    CollectorIndicator.HEALTHY -> TradexaBuy
    CollectorIndicator.WARNING -> TradexaWarning
    CollectorIndicator.FAILURE -> TradexaSell
}
