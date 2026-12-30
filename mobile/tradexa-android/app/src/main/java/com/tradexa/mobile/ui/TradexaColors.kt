package com.tradexa.mobile.ui

import androidx.compose.material3.darkColorScheme
import androidx.compose.ui.graphics.Color

val TradexaBackground = Color(0xFF101820)
val TradexaCard = Color(0xFF1B2936)
val TradexaElevated = Color(0xFF243444)
val TradexaText = Color(0xFFF1F5F9)
val TradexaMuted = Color(0xFF94A3B8)
val TradexaAccent = Color(0xFF38BDF8)
val TradexaBuy = Color(0xFF22C55E)
val TradexaSell = Color(0xFFEF4444)
val TradexaWarning = Color(0xFFF59E0B)
val TradexaBorder = Color(0xFF334155)

fun tradexaColors() = darkColorScheme(
    primary = TradexaAccent,
    onPrimary = TradexaBackground,
    background = TradexaBackground,
    onBackground = TradexaText,
    surface = TradexaCard,
    onSurface = TradexaText,
    surfaceVariant = TradexaElevated,
    onSurfaceVariant = TradexaMuted,
    error = TradexaSell,
    outline = TradexaBorder,
)
