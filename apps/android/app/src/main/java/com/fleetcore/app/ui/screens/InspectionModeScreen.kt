package com.fleetcore.app.ui.screens

import android.content.Context
import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.OfflinePin
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import com.fleetcore.app.data.local.DocumentEntity
import com.fleetcore.app.data.repository.FleetRepository
import com.fleetcore.app.ui.components.DynamicServiceIcon
import com.fleetcore.app.ui.components.parseHexColor
import com.fleetcore.app.ui.theme.FleetAmber
import com.fleetcore.app.ui.theme.FleetCrimson
import com.fleetcore.app.ui.theme.FleetEmerald
import com.fleetcore.app.ui.theme.FleetNavy
import java.io.File

fun shareDocumentPdf(context: Context, doc: DocumentEntity) {
    val path = doc.localFilePath ?: return
    val file = File(path)
    if (!file.exists()) return
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
    val intent = Intent(Intent.ACTION_SEND).apply {
        type = "application/pdf"
        putExtra(Intent.EXTRA_SUBJECT, "Fleet Core Permit: ${doc.title}")
        putExtra(Intent.EXTRA_STREAM, uri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    context.startActivity(Intent.createChooser(intent, "Send Permit to Officer"))
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun InspectionModeScreen(
    repo: FleetRepository,
    unitNumber: String,
    onBack: () -> Unit,
    onOpenDocument: (String) -> Unit
) {
    val context = LocalContext.current
    var docs by remember { mutableStateOf<List<DocumentEntity>>(emptyList()) }

    LaunchedEffect(unitNumber) {
        docs = repo.getDocumentsForUnit(unitNumber)
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text("Roadside Inspection Mode", fontWeight = FontWeight.Bold, fontSize = 18.sp)
                        Text("Unit #$unitNumber • 49 CFR § 390.32", fontSize = 11.sp, color = Color(0xFF93C5FD))
                    }
                },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Back", tint = Color.White)
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = FleetNavy,
                    titleContentColor = Color.White
                )
            )
        }
    ) { padding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            items(docs, key = { it.id }) { doc ->
                val statusColor = when (doc.expiryStatus) {
                    "expired" -> FleetCrimson
                    "critical", "expiring_soon" -> FleetAmber
                    else -> FleetEmerald
                }
                Card(
                    shape = RoundedCornerShape(16.dp),
                    colors = CardDefaults.cardColors(containerColor = Color(0xFF0E1525)),
                    modifier = Modifier.fillMaxWidth().clickable { onOpenDocument(doc.id) }
                ) {
                    Row(
                        modifier = Modifier.padding(14.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier
                                .size(44.dp)
                                .background(parseHexColor(doc.serviceModuleColor), RoundedCornerShape(12.dp))
                        ) {
                            DynamicServiceIcon(
                                iconKey = doc.serviceModuleIconKey,
                                customIconUrl = null,
                                contentDescription = doc.serviceModuleName,
                                modifier = Modifier.size(22.dp)
                            )
                        }
                        Spacer(Modifier.size(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(doc.title, fontWeight = FontWeight.Bold, fontSize = 14.sp, color = Color.White)
                            Text(
                                text = "${doc.unitNumber?.let { "Unit #$it" } ?: "Fleet-Wide"} • Exp: ${doc.expirationDate ?: "No Expiry"}",
                                fontSize = 12.sp,
                                color = Color(0xFF94A3B8)
                            )
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Outlined.OfflinePin, contentDescription = null, tint = FleetEmerald, modifier = Modifier.size(13.dp))
                                Spacer(Modifier.size(4.dp))
                                Text("Cached Offline", fontSize = 11.sp, color = FleetEmerald)
                                Spacer(Modifier.size(8.dp))
                                Surface(shape = RoundedCornerShape(50), color = statusColor.copy(alpha = 0.16f)) {
                                    Text(
                                        text = doc.expiryStatus.replace("_", " ").uppercase(),
                                        color = statusColor,
                                        fontSize = 10.sp,
                                        fontWeight = FontWeight.Bold,
                                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                                    )
                                }
                            }
                        }
                        IconButton(onClick = { shareDocumentPdf(context, doc) }) {
                            Icon(Icons.Outlined.Share, contentDescription = "Share / Email", tint = Color(0xFFCBD5E1))
                        }
                    }
                }
            }
        }
    }
}
