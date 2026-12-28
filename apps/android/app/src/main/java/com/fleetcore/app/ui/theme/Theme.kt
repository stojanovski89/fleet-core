package com.fleetcore.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val FleetNavy = Color(0xFF0B1220)
val FleetNavyLight = Color(0xFF131E35)
val FleetCobalt = Color(0xFF2563EB)
val FleetSurface = Color(0xFFF4F6FA)
val FleetEmerald = Color(0xFF059669)
val FleetAmber = Color(0xFFD97706)
val FleetCrimson = Color(0xFFDC2626)

private val FleetCoreColorScheme = lightColorScheme(
    primary = FleetCobalt,
    onPrimary = Color.White,
    secondary = FleetNavy,
    onSecondary = Color.White,
    background = FleetSurface,
    surface = Color.White,
    onBackground = FleetNavy,
    onSurface = FleetNavy,
    error = FleetCrimson
)

@Composable
fun FleetCoreTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = FleetCoreColorScheme,
        content = content
    )
}
