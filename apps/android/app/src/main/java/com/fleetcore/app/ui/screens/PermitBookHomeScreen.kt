package com.fleetcore.app.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.FactCheck
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.CloudDone
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.OfflinePin
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.SwapHoriz
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.fleetcore.app.data.local.DocumentEntity
import com.fleetcore.app.data.local.ServiceModuleEntity
import com.fleetcore.app.data.repository.FleetRepository
import com.fleetcore.app.ui.components.DynamicServiceIcon
import com.fleetcore.app.ui.components.parseHexColor
import com.fleetcore.app.ui.theme.FleetAmber
import com.fleetcore.app.ui.theme.FleetCardBorder
import com.fleetcore.app.ui.theme.FleetCobalt
import com.fleetcore.app.ui.theme.FleetCrimson
import com.fleetcore.app.ui.theme.FleetCyan
import com.fleetcore.app.ui.theme.FleetEmerald
import com.fleetcore.app.ui.theme.FleetNavy
import com.fleetcore.app.ui.theme.FleetNavyLight
import kotlinx.coroutines.launch

@Composable
fun PermitBookHomeScreen(
    repo: FleetRepository,
    unitNumber: String,
    isOnline: Boolean,
    onChangeTruck: () -> Unit,
    onOpenInspectionMode: () -> Unit,
    onOpenDocument: (String) -> Unit,
    onSignOut: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var modules by remember { mutableStateOf<List<ServiceModuleEntity>>(emptyList()) }
    var docs by remember { mutableStateOf<List<DocumentEntity>>(emptyList()) }
    var syncLabel by remember { mutableStateOf(repo.authStore.lastSyncLabel) }
    var syncing by remember { mutableStateOf(false) }

    suspend fun reload() {
        modules = repo.getModules()
        docs = repo.getDocumentsForUnit(unitNumber)
    }

    LaunchedEffect(unitNumber) { reload() }

    // Smart Visibility: ONLY show services that actually have a real attached paper/permit!
    // Unattached optional icons stay hidden to keep the cockpit spotless.
    val attachedModules = modules.filter { mod -> docs.any { it.serviceModuleId == mod.id } }
    val missingRequired = modules.filter { mod -> mod.isRequired && docs.none { it.serviceModuleId == mod.id } }

    val expiredCount = docs.count { it.expiryStatus == "expired" }
    val soonCount = docs.count { it.expiryStatus == "critical" || it.expiryStatus == "expiring_soon" }

    Column(modifier = Modifier.fillMaxSize().background(FleetNavy)) {
        // Futuristic Gradient Header
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(Brush.horizontalGradient(listOf(Color(0xFF0A162E), Color(0xFF071B2B))))
                .padding(horizontal = 20.dp, vertical = 18.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("FLEET CORE OS", color = FleetCyan, fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.6.sp)
                    Text("Unit #$unitNumber", color = Color.White, fontSize = 26.sp, fontWeight = FontWeight.Bold)
                }
                IconButton(
                    onClick = {
                        if (syncing) return@IconButton
                        syncing = true
                        scope.launch {
                            repo.syncNow(unitNumber)
                            syncLabel = repo.authStore.lastSyncLabel
                            reload()
                            syncing = false
                        }
                    }
                ) {
                    Icon(Icons.Outlined.Refresh, contentDescription = "Sync Now", tint = Color.White)
                }
                IconButton(onClick = onSignOut) {
                    Icon(Icons.AutoMirrored.Outlined.Logout, contentDescription = "Sign Out", tint = Color(0xFF94A3B8))
                }
            }

            Spacer(Modifier.height(10.dp))

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Surface(
                    shape = RoundedCornerShape(50),
                    color = if (isOnline) FleetEmerald.copy(alpha = 0.16f) else FleetAmber.copy(alpha = 0.2f),
                    border = BorderStroke(1.dp, if (isOnline) FleetEmerald.copy(alpha = 0.4f) else FleetAmber.copy(alpha = 0.4f))
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            if (isOnline) Icons.Outlined.CloudDone else Icons.Outlined.CloudOff,
                            contentDescription = null,
                            tint = if (isOnline) FleetEmerald else FleetAmber,
                            modifier = Modifier.size(13.dp)
                        )
                        Spacer(Modifier.size(5.dp))
                        Text(
                            if (syncing) "Syncing..." else if (isOnline) syncLabel else "Offline Cache Active",
                            color = Color.White,
                            fontSize = 11.sp
                        )
                    }
                }
                Surface(
                    shape = RoundedCornerShape(50),
                    color = Color.White.copy(alpha = 0.08f),
                    border = BorderStroke(1.dp, FleetCardBorder),
                    modifier = Modifier.clickable { onChangeTruck() }
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.Outlined.SwapHoriz, contentDescription = null, tint = FleetCyan, modifier = Modifier.size(13.dp))
                        Spacer(Modifier.size(4.dp))
                        Text("Switch Truck", color = Color(0xFFE2E8F0), fontSize = 11.sp)
                    }
                }
            }
        }

        LazyVerticalGrid(
            columns = GridCells.Fixed(2),
            contentPadding = PaddingValues(16.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.fillMaxSize()
        ) {
            // One-Tap Roadside Inspection Packet
            item(span = { GridItemSpan(2) }) {
                Button(
                    onClick = onOpenInspectionMode,
                    colors = ButtonDefaults.buttonColors(containerColor = FleetCobalt),
                    shape = RoundedCornerShape(16.dp),
                    modifier = Modifier.fillMaxWidth().height(54.dp)
                ) {
                    Icon(Icons.AutoMirrored.Outlined.FactCheck, contentDescription = null)
                    Spacer(Modifier.size(10.dp))
                    Text("Roadside Inspection Packet (${docs.size} Docs)", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                }
            }

            if (missingRequired.isNotEmpty()) {
                item(span = { GridItemSpan(2) }) {
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = FleetAmber.copy(alpha = 0.14f),
                        border = BorderStroke(1.dp, FleetAmber.copy(alpha = 0.4f)),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Outlined.WarningAmber, contentDescription = null, tint = FleetAmber, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.size(8.dp))
                            Text(
                                text = "Missing required: ${missingRequired.joinToString { it.name }} (dispatch notified)",
                                color = FleetAmber,
                                fontSize = 12.sp
                            )
                        }
                    }
                }
            }

            if (expiredCount > 0 || soonCount > 0) {
                item(span = { GridItemSpan(2) }) {
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = if (expiredCount > 0) FleetCrimson.copy(alpha = 0.16f) else FleetAmber.copy(alpha = 0.12f),
                        border = BorderStroke(1.dp, if (expiredCount > 0) FleetCrimson.copy(alpha = 0.4f) else FleetAmber.copy(alpha = 0.35f)),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = buildString {
                                if (expiredCount > 0) append("$expiredCount expired paper(s). ")
                                if (soonCount > 0) append("$soonCount expiring soon.")
                            },
                            color = if (expiredCount > 0) Color(0xFFFCA5A5) else FleetAmber,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            modifier = Modifier.padding(12.dp)
                        )
                    }
                }
            }

            // Realistic Mini-Certificate Cards (ONLY attached documents appear here!)
            items(attachedModules, key = { it.id }) { mod ->
                val modDocs = docs.filter { it.serviceModuleId == mod.id }
                val firstDoc = modDocs.first()
                val tileColor = parseHexColor(mod.colorHex)
                val badgeColor = when (firstDoc.expiryStatus) {
                    "expired" -> FleetCrimson
                    "critical", "expiring_soon" -> FleetAmber
                    "valid" -> FleetEmerald
                    else -> FleetCyan
                }

                Card(
                    shape = RoundedCornerShape(18.dp),
                    colors = CardDefaults.cardColors(containerColor = FleetNavyLight),
                    border = BorderStroke(1.dp, FleetCardBorder),
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onOpenDocument(firstDoc.id) }
                ) {
                    Column {
                        // Realistic certificate top accent bar
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(6.dp)
                                .background(tileColor)
                        )
                        Column(Modifier.padding(14.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Box(
                                    contentAlignment = Alignment.Center,
                                    modifier = Modifier
                                        .size(38.dp)
                                        .background(tileColor.copy(alpha = 0.9f), RoundedCornerShape(10.dp))
                                ) {
                                    DynamicServiceIcon(
                                        iconKey = mod.iconKey,
                                        customIconUrl = mod.customIconUrl,
                                        contentDescription = mod.name,
                                        modifier = Modifier.size(20.dp)
                                    )
                                }
                                Spacer(Modifier.weight(1f))
                                Icon(Icons.Outlined.OfflinePin, contentDescription = "Offline Ready", tint = FleetEmerald, modifier = Modifier.size(16.dp))
                            }
                            Spacer(Modifier.height(10.dp))
                            Text(
                                text = mod.name,
                                fontWeight = FontWeight.Bold,
                                fontSize = 13.sp,
                                color = Color.White,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis
                            )
                            Spacer(Modifier.height(3.dp))
                            Text(
                                text = firstDoc.documentNumber ?: firstDoc.originalFilename,
                                fontSize = 10.sp,
                                color = Color(0xFF94A3B8),
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Spacer(Modifier.height(8.dp))
                            Surface(
                                shape = RoundedCornerShape(50),
                                color = badgeColor.copy(alpha = 0.14f)
                            ) {
                                Text(
                                    text = when {
                                        firstDoc.expiryStatus == "expired" -> "EXPIRED"
                                        firstDoc.daysUntilExpiry != null -> "${firstDoc.daysUntilExpiry}d remaining"
                                        else -> "ACTIVE • ${modDocs.size}"
                                    },
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = badgeColor,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
