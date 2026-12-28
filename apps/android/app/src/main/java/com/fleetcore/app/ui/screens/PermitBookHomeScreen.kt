package com.fleetcore.app.ui.screens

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
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.CloudDone
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.FactCheck
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.SwapHoriz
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
import com.fleetcore.app.ui.theme.FleetCobalt
import com.fleetcore.app.ui.theme.FleetCrimson
import com.fleetcore.app.ui.theme.FleetEmerald
import com.fleetcore.app.ui.theme.FleetNavy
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

    val expiredCount = docs.count { it.expiryStatus == "expired" }
    val soonCount = docs.count { it.expiryStatus == "critical" || it.expiryStatus == "expiring_soon" }

    Column(modifier = Modifier.fillMaxSize().background(Color(0xFFF4F6FA))) {
        // Original Fleet Core Navy Header
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(FleetNavy)
                .padding(horizontal = 20.dp, vertical = 18.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("FLEET CORE", color = Color(0xFF93C5FD), fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp)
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
                    color = if (isOnline) Color(0xFF065F46) else Color(0xFF92400E)
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            if (isOnline) Icons.Outlined.CloudDone else Icons.Outlined.CloudOff,
                            contentDescription = null,
                            tint = Color.White,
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
                    color = Color(0xFF1E293B),
                    modifier = Modifier.clickable { onChangeTruck() }
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.Outlined.SwapHoriz, contentDescription = null, tint = Color(0xFFCBD5E1), modifier = Modifier.size(13.dp))
                        Spacer(Modifier.size(4.dp))
                        Text("Switch Truck", color = Color(0xFFCBD5E1), fontSize = 11.sp)
                    }
                }
            }
        }

        // Scrollable dynamic service grid
        LazyVerticalGrid(
            columns = GridCells.Fixed(2),
            contentPadding = PaddingValues(16.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.fillMaxSize()
        ) {
            // One-Tap Roadside Inspection Mode CTA
            item(span = { GridItemSpan(2) }) {
                Button(
                    onClick = onOpenInspectionMode,
                    colors = ButtonDefaults.buttonColors(containerColor = FleetCobalt),
                    shape = RoundedCornerShape(16.dp),
                    modifier = Modifier.fillMaxWidth().height(56.dp)
                ) {
                    Icon(Icons.Outlined.FactCheck, contentDescription = null)
                    Spacer(Modifier.size(10.dp))
                    Text("Roadside Inspection Packet (${docs.size} Docs)", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                }
            }

            if (expiredCount > 0 || soonCount > 0) {
                item(span = { GridItemSpan(2) }) {
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = if (expiredCount > 0) Color(0xFFFEE2E2) else Color(0xFFFEF3C7),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = buildString {
                                if (expiredCount > 0) append("$expiredCount expired document(s). ")
                                if (soonCount > 0) append("$soonCount expiring soon — dispatch alerted.")
                            },
                            color = if (expiredCount > 0) FleetCrimson else Color(0xFF92400E),
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            modifier = Modifier.padding(12.dp)
                        )
                    }
                }
            }

            // Dynamic Admin-Configured Service Tiles
            items(modules, key = { it.id }) { mod ->
                val modDocs = docs.filter { it.serviceModuleId == mod.id }
                val firstDoc = modDocs.firstOrNull()
                val tileColor = parseHexColor(mod.colorHex)
                val badgeColor = when (firstDoc?.expiryStatus) {
                    "expired" -> FleetCrimson
                    "critical", "expiring_soon" -> FleetAmber
                    "valid" -> FleetEmerald
                    else -> Color(0xFF64748B)
                }

                Card(
                    shape = RoundedCornerShape(18.dp),
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    elevation = CardDefaults.cardElevation(defaultElevation = 1.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable {
                            if (firstDoc != null) onOpenDocument(firstDoc.id)
                            else onOpenInspectionMode()
                        }
                ) {
                    Column(Modifier.padding(16.dp)) {
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier
                                .size(44.dp)
                                .background(tileColor, RoundedCornerShape(12.dp))
                        ) {
                            DynamicServiceIcon(
                                iconKey = mod.iconKey,
                                customIconUrl = mod.customIconUrl,
                                contentDescription = mod.name,
                                modifier = Modifier.size(24.dp)
                            )
                        }
                        Spacer(Modifier.height(12.dp))
                        Text(
                            text = mod.name,
                            fontWeight = FontWeight.SemiBold,
                            fontSize = 14.sp,
                            color = FleetNavy,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(
                            text = when {
                                modDocs.isEmpty() -> "No file uploaded"
                                firstDoc?.expiryStatus == "expired" -> "Expired"
                                firstDoc?.daysUntilExpiry != null -> "${firstDoc.daysUntilExpiry}d remaining"
                                else -> "${modDocs.size} offline file(s)"
                            },
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Medium,
                            color = if (modDocs.isEmpty()) Color(0xFF94A3B8) else badgeColor
                        )
                    }
                }
            }
        }
    }
}
