package com.fleetcore.app.ui.components

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AssignmentTurnedIn
import androidx.compose.material.icons.outlined.Badge
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.LocalFireDepartment
import androidx.compose.material.icons.outlined.LocalGasStation
import androidx.compose.material.icons.outlined.LocalShipping
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Public
import androidx.compose.material.icons.automirrored.outlined.ReceiptLong
import androidx.compose.material.icons.outlined.Radio
import androidx.compose.material.icons.outlined.Scale
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.Thermostat
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material.icons.outlined.Build
import androidx.compose.material.icons.outlined.EmojiEvents
import androidx.compose.material.icons.outlined.Spa
import androidx.compose.material.icons.outlined.WorkspacePremium
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import coil.compose.AsyncImage

fun iconVectorForKey(key: String): ImageVector = when (key) {
    "shield-check" -> Icons.Outlined.Shield
    "file-badge" -> Icons.Outlined.WorkspacePremium
    "id-card" -> Icons.Outlined.Badge
    "truck" -> Icons.Outlined.LocalShipping
    "clipboard-check" -> Icons.Outlined.AssignmentTurnedIn
    "fuel" -> Icons.Outlined.LocalGasStation
    "scale" -> Icons.Outlined.Scale
    "map-pin" -> Icons.Outlined.LocationOn
    "alert-triangle" -> Icons.Outlined.WarningAmber
    "wrench" -> Icons.Outlined.Build
    "globe" -> Icons.Outlined.Public
    "radio" -> Icons.Outlined.Radio
    "receipt" -> Icons.AutoMirrored.Outlined.ReceiptLong
    "lock" -> Icons.Outlined.Lock
    "thermometer" -> Icons.Outlined.Thermostat
    "leaf" -> Icons.Outlined.Spa
    "flame" -> Icons.Outlined.LocalFireDepartment
    "award" -> Icons.Outlined.EmojiEvents
    "folder-open" -> Icons.Outlined.FolderOpen
    else -> Icons.Outlined.Description
}

@Composable
fun DynamicServiceIcon(
    iconKey: String,
    customIconUrl: String?,
    contentDescription: String,
    modifier: Modifier = Modifier,
    tint: Color = Color.White
) {
    if (!customIconUrl.isNullOrBlank()) {
        AsyncImage(
            model = customIconUrl,
            contentDescription = contentDescription,
            modifier = modifier
        )
    } else {
        Icon(
            imageVector = iconVectorForKey(iconKey),
            contentDescription = contentDescription,
            tint = tint,
            modifier = modifier
        )
    }
}

fun parseHexColor(hex: String, fallback: Color = Color(0xFF2563EB)): Color {
    return try {
        Color(android.graphics.Color.parseColor(hex))
    } catch (_: Exception) {
        fallback
    }
}
