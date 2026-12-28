package com.fleetcore.app.data.local

import android.content.Context
import android.content.SharedPreferences
import android.util.Base64
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.fleetcore.app.BuildConfig
import java.security.SecureRandom
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

/**
 * Hardware-backed encrypted store holding:
 * - Online SSO access token & 30-day offline credential bundle
 * - Salted PBKDF2-HMAC-SHA256 hash of driver's offline PIN
 * - Last selected truck number, sync timestamp, and API endpoint
 */
class SecureAuthStore(context: Context) {
    private val prefs: SharedPreferences

    init {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        prefs = EncryptedSharedPreferences.create(
            context,
            "fleet_core_secure_auth",
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
    }

    var apiBaseUrl: String
        get() = prefs.getString("api_base_url", BuildConfig.API_BASE_URL) ?: BuildConfig.API_BASE_URL
        set(value) {
            val normalized = if (value.endsWith("/")) value else "$value/"
            prefs.edit().putString("api_base_url", normalized).apply()
        }

    var accessToken: String?
        get() = prefs.getString("access_token", null)
        set(value) = prefs.edit().putString("access_token", value).apply()

    var offlineToken: String?
        get() = prefs.getString("offline_token", null)
        set(value) = prefs.edit().putString("offline_token", value).apply()

    var offlineExpiresAtMs: Long
        get() = prefs.getLong("offline_expires_at_ms", 0L)
        set(value) = prefs.edit().putLong("offline_expires_at_ms", value).apply()

    var userEmail: String?
        get() = prefs.getString("user_email", null)
        set(value) = prefs.edit().putString("user_email", value).apply()

    var userFullName: String?
        get() = prefs.getString("user_full_name", null)
        set(value) = prefs.edit().putString("user_full_name", value).apply()

    var selectedUnitNumber: String?
        get() = prefs.getString("selected_unit_number", null)
        set(value) = prefs.edit().putString("selected_unit_number", value).apply()

    var lastSyncLabel: String
        get() = prefs.getString("last_sync_label", "Not synced yet") ?: "Not synced yet"
        set(value) = prefs.edit().putString("last_sync_label", value).apply()

    var biometricEnabled: Boolean
        get() = prefs.getBoolean("biometric_enabled", false)
        set(value) = prefs.edit().putBoolean("biometric_enabled", value).apply()

    fun hasValidOfflineSession(): Boolean {
        return !offlineToken.isNullOrBlank() &&
            !userEmail.isNullOrBlank() &&
            System.currentTimeMillis() < offlineExpiresAtMs
    }

    fun hasOfflinePin(): Boolean = !prefs.getString("pin_hash", null).isNullOrBlank()

    fun saveSession(
        accessToken: String,
        offlineToken: String,
        offlineValidDays: Int,
        email: String,
        fullName: String
    ) {
        val expiresMs = System.currentTimeMillis() + offlineValidDays.toLong() * 24L * 60L * 60L * 1000L
        prefs.edit()
            .putString("access_token", accessToken)
            .putString("offline_token", offlineToken)
            .putLong("offline_expires_at_ms", expiresMs)
            .putString("user_email", email)
            .putString("user_full_name", fullName)
            .apply()
    }

    fun setOfflinePin(pin: String) {
        val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
        val hash = pbkdf2(pin, salt)
        prefs.edit()
            .putString("pin_salt", Base64.encodeToString(salt, Base64.NO_WRAP))
            .putString("pin_hash", Base64.encodeToString(hash, Base64.NO_WRAP))
            .apply()
    }

    fun verifyOfflinePin(pin: String): Boolean {
        val saltB64 = prefs.getString("pin_salt", null) ?: return false
        val expectedB64 = prefs.getString("pin_hash", null) ?: return false
        val salt = Base64.decode(saltB64, Base64.NO_WRAP)
        val actual = pbkdf2(pin, salt)
        val expected = Base64.decode(expectedB64, Base64.NO_WRAP)
        if (actual.size != expected.size) return false
        var diff = 0
        for (i in actual.indices) diff = diff or (actual[i].toInt() xor expected[i].toInt())
        return diff == 0
    }

    fun clearSession() {
        prefs.edit()
            .remove("access_token")
            .remove("offline_token")
            .remove("offline_expires_at_ms")
            .apply()
    }

    private fun pbkdf2(pin: String, salt: ByteArray): ByteArray {
        val spec = PBEKeySpec(pin.toCharArray(), salt, 12000, 256)
        return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
    }
}
