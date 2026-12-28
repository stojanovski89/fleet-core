package com.fleetcore.app.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.WorkspacePremium
import androidx.compose.material.icons.outlined.CameraAlt
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Navigation
import androidx.compose.material.icons.outlined.RadioButtonChecked
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.fleetcore.app.ui.theme.FleetAmber
import com.fleetcore.app.ui.theme.FleetCardBorder
import com.fleetcore.app.ui.theme.FleetCobalt
import com.fleetcore.app.ui.theme.FleetCyan
import com.fleetcore.app.ui.theme.FleetEmerald
import com.fleetcore.app.ui.theme.FleetNavy
import com.fleetcore.app.ui.theme.FleetNavyLight

data class DriverTripItem(
    val loadNumber: String,
    val customer: String,
    val pickup: String,
    val delivery: String,
    val routeMiles: Int,
    val bonusMiles: Int,
    val bonusReason: String,
    val payModel: String, // "per_mile" | "percent_of_load"
    val ratePerMile: Double,
    val loadRevenue: Double,
    val driverPercent: Double,
    val status: String,
    val bolScanned: Boolean
) {
    val totalPaidMiles: Int get() = routeMiles + bonusMiles
    val totalPay: Double
        get() = if (payModel == "percent_of_load") {
            loadRevenue * driverPercent / 100.0
        } else {
            totalPaidMiles * ratePerMile
        }
}

@Composable
fun TripsAndBolScreen(unitNumber: String) {
    val context = LocalContext.current
    var scanNotice by remember { mutableStateOf<String?>(null) }

    val trips = remember(unitNumber) {
        listOf(
            DriverTripItem(
                loadNumber = "FC-8401",
                customer = "Midwest Logistics Corp",
                pickup = "Chicago, IL 60638",
                delivery = "Columbus, OH 43228",
                routeMiles = 300,
                bonusMiles = 200,
                bonusReason = "Detour & priority wait bonus",
                payModel = "per_mile",
                ratePerMile = 0.68,
                loadRevenue = 2450.0,
                driverPercent = 0.0,
                status = "IN TRANSIT • AUTO CHECKED-IN",
                bolScanned = false
            ),
            DriverTripItem(
                loadNumber = "FC-8402",
                customer = "Sunbelt Foods Inc",
                pickup = "Dallas, TX 75241",
                delivery = "Atlanta, GA 30315",
                routeMiles = 781,
                bonusMiles = 0,
                bonusReason = "",
                payModel = "percent_of_load",
                ratePerMile = 0.0,
                loadRevenue = 3400.0,
                driverPercent = 26.0,
                status = "ASSIGNED",
                bolScanned = false
            )
        )
    }

    var scannedLoad by remember { mutableStateOf<String?>(null) }
    val cameraLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.TakePicturePreview()
    ) { bitmap ->
        if (bitmap != null) {
            scanNotice = "BOL photo captured for ${scannedLoad ?: "load"} — queued for S3 upload."
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(FleetNavy)
    ) {
        // Futuristic Header
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .background(Brush.horizontalGradient(listOf(Color(0xFF0A162E), Color(0xFF071B2B))))
                .padding(horizontal = 20.dp, vertical = 18.dp)
        ) {
            Column {
                Text(
                    "TRIPS, BOL & PAY",
                    color = FleetCyan,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 1.6.sp
                )
                Text(
                    "Active Loads • Unit #$unitNumber",
                    color = Color.White,
                    fontSize = 22.sp,
                    fontWeight = FontWeight.Bold
                )
                Spacer(Modifier.height(8.dp))
                Surface(
                    shape = RoundedCornerShape(50),
                    color = FleetEmerald.copy(alpha = 0.14f),
                    border = BorderStroke(1.dp, FleetEmerald.copy(alpha = 0.35f))
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.Outlined.RadioButtonChecked, contentDescription = null, tint = FleetEmerald, modifier = Modifier.size(13.dp))
                        Spacer(Modifier.size(6.dp))
                        Text(
                            "Auto Geofence: 0.5 mi / 5 min wait • Low Battery",
                            color = FleetEmerald,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Medium
                        )
                    }
                }
            }
        }

        scanNotice?.let { msg ->
            Surface(
                color = FleetCobalt.copy(alpha = 0.2f),
                border = BorderStroke(1.dp, FleetCyan.copy(alpha = 0.4f)),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)
            ) {
                Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Outlined.CheckCircle, contentDescription = null, tint = FleetCyan, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.size(8.dp))
                    Text(msg, color = Color.White, fontSize = 12.sp)
                }
            }
        }

        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            items(trips, key = { it.loadNumber }) { t ->
                Card(
                    shape = RoundedCornerShape(20.dp),
                    colors = CardDefaults.cardColors(containerColor = FleetNavyLight),
                    border = BorderStroke(1.dp, FleetCardBorder),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(Modifier.padding(18.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text(t.loadNumber, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                                Text(t.customer, color = Color(0xFF94A3B8), fontSize = 12.sp)
                            }
                            Surface(
                                shape = RoundedCornerShape(50),
                                color = FleetCyan.copy(alpha = 0.15f)
                            ) {
                                Text(
                                    t.status,
                                    color = FleetCyan,
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.Bold,
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                                )
                            }
                        }

                        Spacer(Modifier.height(12.dp))
                        Text("Pickup:  ${t.pickup}", color = Color(0xFFE2E8F0), fontSize = 13.sp)
                        Text("Delivery: ${t.delivery}", color = FleetCyan, fontSize = 13.sp, fontWeight = FontWeight.Medium)

                        Spacer(Modifier.height(14.dp))

                        // Pay & Bonus Miles Transparency Card
                        Surface(
                            shape = RoundedCornerShape(14.dp),
                            color = FleetEmerald.copy(alpha = 0.1f),
                            border = BorderStroke(1.dp, FleetEmerald.copy(alpha = 0.3f)),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(Modifier.padding(12.dp)) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text("Estimated Settlement", color = Color(0xFFCBD5E1), fontSize = 12.sp, modifier = Modifier.weight(1f))
                                    Text(
                                        "$${String.format("%.2f", t.totalPay)}",
                                        color = FleetEmerald,
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 20.sp
                                    )
                                }
                                Spacer(Modifier.height(4.dp))
                                if (t.payModel == "per_mile") {
                                    Text(
                                        "${t.routeMiles} route mi + ${t.bonusMiles} bonus mi = ${t.totalPaidMiles} paid mi × $${String.format("%.2f", t.ratePerMile)}/mi",
                                        color = Color(0xFFE2E8F0),
                                        fontSize = 12.sp
                                    )
                                } else {
                                    Text(
                                        "${String.format("%.1f", t.driverPercent)}% of $${String.format("%.2f", t.loadRevenue)} load revenue",
                                        color = Color(0xFFE2E8F0),
                                        fontSize = 12.sp
                                    )
                                }
                                if (t.bonusMiles > 0) {
                                    Spacer(Modifier.height(4.dp))
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Icon(Icons.Outlined.WorkspacePremium, contentDescription = null, tint = FleetAmber, modifier = Modifier.size(14.dp))
                                        Spacer(Modifier.size(4.dp))
                                        Text(
                                            "+${t.bonusMiles} Bonus Miles Awarded (${t.bonusReason})",
                                            color = FleetAmber,
                                            fontSize = 11.sp,
                                            fontWeight = FontWeight.SemiBold
                                        )
                                    }
                                }
                            }
                        }

                        Spacer(Modifier.height(12.dp))

                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                            OutlinedButton(
                                onClick = {
                                    val uri = Uri.parse(
                                        "https://www.google.com/maps/dir/?api=1&origin=${Uri.encode(t.pickup)}&destination=${Uri.encode(t.delivery)}"
                                    )
                                    context.startActivity(Intent(Intent.ACTION_VIEW, uri))
                                },
                                shape = RoundedCornerShape(12.dp),
                                border = BorderStroke(1.dp, FleetCardBorder),
                                modifier = Modifier.weight(1f)
                            ) {
                                Icon(Icons.Outlined.Navigation, contentDescription = null, tint = FleetCyan, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.size(6.dp))
                                Text("Google Route", color = Color.White, fontSize = 12.sp)
                            }
                            Button(
                                onClick = {
                                    scannedLoad = t.loadNumber
                                    cameraLauncher.launch(null)
                                },
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = FleetCobalt),
                                modifier = Modifier.weight(1f)
                            ) {
                                Icon(Icons.Outlined.CameraAlt, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.size(6.dp))
                                Text("Scan BOL", fontSize = 12.sp)
                            }
                        }
                    }
                }
            }
        }
    }
}
