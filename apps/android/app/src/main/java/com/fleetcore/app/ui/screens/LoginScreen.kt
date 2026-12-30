package com.fleetcore.app.ui.screens

import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.Fingerprint
import androidx.compose.material.icons.outlined.Key
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.Wifi
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.fleetcore.app.BuildConfig
import com.fleetcore.app.data.repository.FleetRepository
import com.fleetcore.app.ui.theme.FleetCobalt
import com.fleetcore.app.ui.theme.FleetEmerald
import com.fleetcore.app.ui.theme.FleetNavy
import kotlinx.coroutines.launch

@Composable
fun LoginScreen(
    repo: FleetRepository,
    isOnline: Boolean,
    onAuthenticated: () -> Unit,
    onRequestBiometric: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val authStore = repo.authStore

    var email by remember { mutableStateOf(authStore.userEmail ?: "driver1001@express.local") }
    var pin by remember { mutableStateOf("") }
    var showServerConfig by remember { mutableStateOf(false) }
    var serverUrl by remember { mutableStateOf(authStore.apiBaseUrl) }
    var tenantDomain by remember { mutableStateOf(authStore.tenantDomain) }
    var loading by remember { mutableStateOf(false) }
    var statusMessage by remember { mutableStateOf<String?>(null) }

    val hasOfflineSession = authStore.hasValidOfflineSession()
    val hasOfflinePin = authStore.hasOfflinePin()

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(FleetNavy)
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(24.dp),
            verticalArrangement = Arrangement.Center
        ) {
            // Brand mark
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth()
            ) {
                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = FleetCobalt,
                    modifier = Modifier.size(48.dp)
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Text("SB1", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                    }
                }
                Spacer(Modifier.size(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text("stoneBridgeOne", color = Color.White, fontSize = 24.sp, fontWeight = FontWeight.Bold)
                    Text("Permit Vault • Drop Bridge (${authStore.tenantDomain})", color = Color(0xFF94A3B8), fontSize = 12.sp)
                }
                IconButton(onClick = { showServerConfig = !showServerConfig }) {
                    Icon(Icons.Outlined.Settings, contentDescription = "Server URL", tint = Color(0xFF94A3B8))
                }
            }

            Spacer(Modifier.height(16.dp))

            // Connectivity badge
            Surface(
                shape = RoundedCornerShape(50),
                color = if (isOnline) Color(0xFF064E3B) else Color(0xFF78350F)
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = if (isOnline) Icons.Outlined.Wifi else Icons.Outlined.CloudOff,
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.size(14.dp)
                    )
                    Spacer(Modifier.size(6.dp))
                    Text(
                        text = if (isOnline) "Online — SSO Ready" else "Offline Mode — Use PIN or Biometric",
                        color = Color.White,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium
                    )
                }
            }

            Spacer(Modifier.height(20.dp))

            if (showServerConfig) {
                Card(
                    shape = RoundedCornerShape(18.dp),
                    colors = CardDefaults.cardColors(containerColor = Color(0xFF131E35)),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(Modifier.padding(16.dp)) {
                        Text("stoneBridgeOne Custom Domain & Gateway URL", color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                        Spacer(Modifier.height(8.dp))
                        OutlinedTextField(
                            value = tenantDomain,
                            onValueChange = {
                                tenantDomain = it
                                authStore.tenantDomain = it
                            },
                            label = { Text("Client Custom Domain") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                        Spacer(Modifier.height(8.dp))
                        OutlinedTextField(
                            value = serverUrl,
                            onValueChange = { serverUrl = it },
                            label = { Text("API Gateway URL") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                            label = { Text("Gateway URL", color = Color(0xFF94A3B8)) }
                        )
                        Spacer(Modifier.height(8.dp))
                        Button(
                            onClick = {
                                authStore.apiBaseUrl = serverUrl.trim()
                                showServerConfig = false
                                statusMessage = "Saved API URL: ${authStore.apiBaseUrl}"
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) { Text("Save Endpoint") }
                    }
                }
                Spacer(Modifier.height(16.dp))
            }

            Card(
                shape = RoundedCornerShape(24.dp),
                colors = CardDefaults.cardColors(containerColor = Color.White),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(Modifier.padding(22.dp)) {
                    Text(
                        text = "Sign In",
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.Bold,
                        color = FleetNavy
                    )
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = "Use company SSO when connected, or unlock offline with your saved PIN.",
                        fontSize = 13.sp,
                        color = Color(0xFF64748B)
                    )

                    Spacer(Modifier.height(16.dp))

                    OutlinedTextField(
                        value = email,
                        onValueChange = { email = it },
                        label = { Text("Driver Work Email (SSO)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )

                    Spacer(Modifier.height(12.dp))

                    Button(
                        onClick = {
                            if (BuildConfig.OIDC_ISSUER_URL.isNotBlank() && BuildConfig.OIDC_CLIENT_ID.isNotBlank()) {
                                val uri = Uri.parse(
                                    "${BuildConfig.OIDC_ISSUER_URL}/oauth2/authorize" +
                                        "?response_type=code&client_id=${BuildConfig.OIDC_CLIENT_ID}" +
                                        "&redirect_uri=fleetcore://auth/callback&scope=openid+email+profile"
                                )
                                CustomTabsIntent.Builder().build().launchUrl(context, uri)
                            } else {
                                loading = true
                                statusMessage = null
                                scope.launch {
                                    val result = repo.loginWithSso("dev", email.trim(), "Fleet Driver")
                                    loading = false
                                    if (result.isSuccess) {
                                        if (pin.length >= 4) authStore.setOfflinePin(pin)
                                        onAuthenticated()
                                    } else {
                                        statusMessage = "Could not reach Fleet Core server. Tap 'Continue Offline (Demo)' to test locally."
                                    }
                                }
                            }
                        },
                        enabled = !loading && email.isNotBlank(),
                        colors = ButtonDefaults.buttonColors(containerColor = FleetCobalt),
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier.fillMaxWidth().height(50.dp)
                    ) {
                        if (loading) {
                            CircularProgressIndicator(color = Color.White, modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                        } else {
                            Icon(Icons.Outlined.Shield, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.size(8.dp))
                            Text("Continue with Company SSO", fontWeight = FontWeight.SemiBold)
                        }
                    }

                    Spacer(Modifier.height(18.dp))

                    // Offline PIN / Biometric section
                    Text(
                        text = if (hasOfflineSession && hasOfflinePin) "Offline PIN Unlock" else "Set Offline Fallback PIN (4–6 digits)",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = FleetNavy
                    )
                    Spacer(Modifier.height(8.dp))

                    OutlinedTextField(
                        value = pin,
                        onValueChange = { if (it.length <= 6 && it.all(Char::isDigit)) pin = it },
                        label = { Text("Offline PIN") },
                        singleLine = true,
                        visualTransformation = PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                        modifier = Modifier.fillMaxWidth()
                    )

                    Spacer(Modifier.height(10.dp))

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        OutlinedButton(
                            onClick = {
                                if (hasOfflineSession && hasOfflinePin) {
                                    if (authStore.verifyOfflinePin(pin)) {
                                        onAuthenticated()
                                    } else {
                                        statusMessage = "Incorrect offline PIN."
                                    }
                                } else {
                                    if (pin.length < 4) {
                                        statusMessage = "Enter at least 4 digits to set your offline PIN."
                                    } else {
                                        loading = true
                                        scope.launch {
                                            repo.startOfflineDemoSession(email.trim(), pin)
                                            loading = false
                                            onAuthenticated()
                                        }
                                    }
                                }
                            },
                            shape = RoundedCornerShape(14.dp),
                            modifier = Modifier.weight(1f).height(46.dp)
                        ) {
                            Icon(Icons.Outlined.Key, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.size(6.dp))
                            Text(if (hasOfflineSession && hasOfflinePin) "Unlock Offline" else "Continue Offline")
                        }

                        if (hasOfflineSession) {
                            OutlinedButton(
                                onClick = onRequestBiometric,
                                shape = RoundedCornerShape(14.dp),
                                modifier = Modifier.height(46.dp)
                            ) {
                                Icon(Icons.Outlined.Fingerprint, contentDescription = "Biometric Unlock", tint = FleetEmerald)
                            }
                        }
                    }

                    if (!hasOfflinePin) {
                        TextButton(
                            onClick = {
                                loading = true
                                scope.launch {
                                    repo.startOfflineDemoSession(email.trim(), if (pin.length >= 4) pin else "1234")
                                    loading = false
                                    onAuthenticated()
                                }
                            },
                            modifier = Modifier.align(Alignment.CenterHorizontally)
                        ) {
                            Text("Quick Offline Preview (PIN: 1234)", fontSize = 12.sp, color = FleetCobalt)
                        }
                    }

                    statusMessage?.let { msg ->
                        Spacer(Modifier.height(10.dp))
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = Color(0xFFFEF3C7),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                text = msg,
                                color = Color(0xFF92400E),
                                fontSize = 12.sp,
                                modifier = Modifier.padding(10.dp)
                            )
                        }
                    }
                }
            }
        }
    }
}
