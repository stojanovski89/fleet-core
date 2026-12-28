package com.fleetcore.app.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.LocalShipping
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.fleetcore.app.data.local.VehicleEntity
import com.fleetcore.app.data.repository.FleetRepository
import com.fleetcore.app.ui.theme.FleetCobalt
import com.fleetcore.app.ui.theme.FleetEmerald
import com.fleetcore.app.ui.theme.FleetNavy

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TruckSelectorScreen(
    repo: FleetRepository,
    onSelectUnit: (String) -> Unit,
    onBack: (() -> Unit)? = null
) {
    var query by remember { mutableStateOf("") }
    var vehicles by remember { mutableStateOf<List<VehicleEntity>>(emptyList()) }
    val activeUnit = repo.authStore.selectedUnitNumber

    LaunchedEffect(query) {
        vehicles = repo.searchVehicles(query)
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Select Truck Number", fontWeight = FontWeight.Bold) },
                navigationIcon = {
                    if (onBack != null) {
                        IconButton(onClick = onBack) {
                            Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Back", tint = Color.White)
                        }
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = FleetNavy,
                    titleContentColor = Color.White
                )
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(16.dp)
        ) {
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = null) },
                placeholder = { Text("Search unit #, VIN, or plate (offline ready)...") },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(Modifier.height(10.dp))
            Text(
                text = "Showing ${vehicles.size} cached vehicle(s) • Works offline",
                fontSize = 12.sp,
                color = Color(0xFF64748B)
            )
            Spacer(Modifier.height(10.dp))

            LazyColumn(
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                items(vehicles, key = { it.id }) { v ->
                    val isSelected = v.unitNumber == activeUnit
                    Card(
                        shape = RoundedCornerShape(16.dp),
                        colors = CardDefaults.cardColors(
                            containerColor = if (isSelected) Color(0xFFEFF6FF) else Color.White
                        ),
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable {
                                repo.authStore.selectedUnitNumber = v.unitNumber
                                onSelectUnit(v.unitNumber)
                            }
                    ) {
                        Row(
                            modifier = Modifier.padding(16.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Surface(
                                shape = RoundedCornerShape(12.dp),
                                color = if (isSelected) FleetCobalt else Color(0xFFF1F5F9),
                                modifier = Modifier.size(44.dp)
                            ) {
                                Icon(
                                    Icons.Outlined.LocalShipping,
                                    contentDescription = null,
                                    tint = if (isSelected) Color.White else FleetNavy,
                                    modifier = Modifier.padding(10.dp)
                                )
                            }
                            Spacer(Modifier.size(14.dp))
                            Column(Modifier.weight(1f)) {
                                Text(
                                    text = "Unit #${v.unitNumber}",
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 16.sp,
                                    color = FleetNavy
                                )
                                Text(
                                    text = listOfNotNull(v.modelYear?.toString(), v.make, v.model).joinToString(" ").ifBlank { "Commercial Tractor" },
                                    fontSize = 13.sp,
                                    color = Color(0xFF475569)
                                )
                                Text(
                                    text = "${v.plateState ?: ""} ${v.plateNumber ?: ""} • ${v.terminal ?: "Fleet"}",
                                    fontSize = 11.sp,
                                    color = Color(0xFF64748B)
                                )
                            }
                            if (isSelected) {
                                Icon(Icons.Outlined.CheckCircle, contentDescription = "Selected", tint = FleetEmerald)
                            }
                        }
                    }
                }
            }
        }
    }
}
