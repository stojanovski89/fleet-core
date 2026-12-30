package com.fleetcore.app

import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.biometric.BiometricPrompt
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.FolderCopy
import androidx.compose.material.icons.outlined.Route
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.lifecycleScope
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.fleetcore.app.data.repository.FleetRepository
import com.fleetcore.app.sync.SyncWorker
import com.fleetcore.app.ui.screens.DocumentViewerScreen
import com.fleetcore.app.ui.screens.InspectionModeScreen
import com.fleetcore.app.ui.screens.LoginScreen
import com.fleetcore.app.ui.screens.PermitBookHomeScreen
import com.fleetcore.app.ui.screens.TripsAndBolScreen
import com.fleetcore.app.ui.screens.TruckSelectorScreen
import com.fleetcore.app.ui.theme.FleetCoreTheme
import kotlinx.coroutines.launch

class MainActivity : FragmentActivity() {
    private lateinit var repo: FleetRepository

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        repo = FleetRepository(applicationContext)
        SyncWorker.schedulePeriodicSync(applicationContext)
        handleOidcCallback(intent)

        setContent {
            FleetCoreTheme {
                val navController = rememberNavController()
                var isOnline by remember { mutableStateOf(checkOnline()) }

                DisposableEffect(Unit) {
                    val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
                    val callback = object : ConnectivityManager.NetworkCallback() {
                        override fun onAvailable(network: Network) {
                            isOnline = true
                        }
                        override fun onLost(network: Network) {
                            isOnline = checkOnline()
                        }
                    }
                    cm.registerDefaultNetworkCallback(callback)
                    onDispose { cm.unregisterNetworkCallback(callback) }
                }

                NavHost(navController = navController, startDestination = "login") {
                    composable("login") {
                        LoginScreen(
                            repo = repo,
                            isOnline = isOnline,
                            onAuthenticated = {
                                val next = if (repo.authStore.selectedUnitNumber != null) "home" else "trucks"
                                navController.navigate(next) {
                                    popUpTo("login") { inclusive = true }
                                }
                            },
                            onRequestBiometric = {
                                promptBiometric {
                                    val next = if (repo.authStore.selectedUnitNumber != null) "home" else "trucks"
                                    navController.navigate(next) {
                                        popUpTo("login") { inclusive = true }
                                    }
                                }
                            }
                        )
                    }

                    composable("trucks") {
                        TruckSelectorScreen(
                            repo = repo,
                            onSelectUnit = {
                                lifecycleScope.launch { repo.syncNow(it) }
                                navController.navigate("home") {
                                    popUpTo("trucks") { inclusive = true }
                                }
                            },
                            onBack = if (repo.authStore.selectedUnitNumber != null) {
                                { navController.popBackStack() }
                            } else null
                        )
                    }

                    composable("home") {
                        val unit = repo.authStore.selectedUnitNumber ?: "1001"
                        val hasPermitVault = repo.authStore.enablePermitVault
                        val hasDropBridge = repo.authStore.enableDropBridge
                        var selectedTab by remember { mutableIntStateOf(if (hasPermitVault) 0 else 1) }

                        Scaffold(
                            bottomBar = {
                                // Dynamically show ONLY the apps enabled for this client in stoneBridgeOne!
                                if (hasPermitVault && hasDropBridge) {
                                    NavigationBar(containerColor = Color(0xFF0A1222)) {
                                        NavigationBarItem(
                                            selected = selectedTab == 0,
                                            onClick = { selectedTab = 0 },
                                            icon = { Icon(Icons.Outlined.FolderCopy, contentDescription = "Permit Vault") },
                                            label = { Text("Permit Vault") }
                                        )
                                        NavigationBarItem(
                                            selected = selectedTab == 1,
                                            onClick = { selectedTab = 1 },
                                            icon = { Icon(Icons.Outlined.Route, contentDescription = "Drop Bridge") },
                                            label = { Text("Drop Bridge") }
                                        )
                                    }
                                }
                            }
                        ) { innerPadding ->
                            Box(Modifier.padding(innerPadding)) {
                                if (selectedTab == 0 && hasPermitVault) {
                                    PermitBookHomeScreen(
                                        repo = repo,
                                        unitNumber = unit,
                                        isOnline = isOnline,
                                        onChangeTruck = { navController.navigate("trucks") },
                                        onOpenInspectionMode = { navController.navigate("inspection") },
                                        onOpenDocument = { id -> navController.navigate("viewer/$id") },
                                        onSignOut = {
                                            repo.authStore.clearSession()
                                            navController.navigate("login") {
                                                popUpTo(0) { inclusive = true }
                                            }
                                        }
                                    )
                                } else {
                                    TripsAndBolScreen(unitNumber = unit)
                                }
                            }
                        }
                    }

                    composable("inspection") {
                        val unit = repo.authStore.selectedUnitNumber ?: "1001"
                        InspectionModeScreen(
                            repo = repo,
                            unitNumber = unit,
                            onBack = { navController.popBackStack() },
                            onOpenDocument = { id -> navController.navigate("viewer/$id") }
                        )
                    }

                    composable(
                        route = "viewer/{docId}",
                        arguments = listOf(navArgument("docId") { type = NavType.StringType })
                    ) { backStack ->
                        val docId = backStack.arguments?.getString("docId") ?: return@composable
                        DocumentViewerScreen(
                            repo = repo,
                            documentId = docId,
                            onBack = { navController.popBackStack() }
                        )
                    }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleOidcCallback(intent)
    }

    private fun handleOidcCallback(intent: Intent?) {
        val uri = intent?.data ?: return
        if ((uri.scheme == "stonebridgeone" || uri.scheme == "fleetcore") && uri.host == "auth" && uri.path?.startsWith("/callback") == true) {
            val code = uri.getQueryParameter("code") ?: return
            lifecycleScope.launch {
                repo.loginWithSso("cognito", "", "", authorizationCode = code)
            }
        }
    }

    private fun promptBiometric(onSuccess: () -> Unit) {
        val executor = ContextCompat.getMainExecutor(this)
        val prompt = BiometricPrompt(
            this,
            executor,
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    onSuccess()
                }
            }
        )
        val info = BiometricPrompt.PromptInfo.Builder()
            .setTitle("Unlock stoneBridgeOne Offline")
            .setSubtitle("Verify your identity to access cached Permit Vault & Drop Bridge data")
            .setNegativeButtonText("Use PIN")
            .build()
        prompt.authenticate(info)
    }

    private fun checkOnline(): Boolean {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val active = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(active) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }
}
