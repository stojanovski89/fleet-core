package com.fleetcore.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val FleetNavy = Color(0xFF070B14)
val FleetNavyLight = Color(0xFF0E1525)
val FleetCardBorder = Color(0xFF1F2B44)
val FleetCobalt = Color(0xFF2563EB)
val FleetCyan = Color(0xFF06B6D4)
val FleetSurface = Color(0xFF070B14)
val FleetEmerald = Color(0xFF10B981)
val FleetAmber = Color(0xFFF59E0B)
val FleetCrimson = Color(0xFFEF4444)

private val FleetCoreColorScheme = darkColorScheme(
    primary = FleetCobalt,
    onPrimary = Color.White,
    secondary = FleetCyan,
    onSecondary = Color(0xFF04101A),
    background = FleetSurface,
    surface = FleetNavyLight,
    onBackground = Color(0xFFE2E8F0),
    onSurface = Color(0xFFE2E8F0),
    error = FleetCrimson
)

@Composable
fun FleetCoreTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = FleetCoreColorScheme,
        content = content
    )
}
