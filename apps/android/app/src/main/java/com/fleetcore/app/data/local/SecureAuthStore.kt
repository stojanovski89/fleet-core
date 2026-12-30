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
 * stoneBridgeOne Hardware-backed Encrypted Auth Store:
 * - Online RS256 access token & 30-day offline credential bundle
 * - Custom client domain binding & live app entitlements (Permit Vault / Drop Bridge)
 * - OWASP-hardened 600,000-iteration PBKDF2-HMAC-SHA256 offline PIN with brute-force lockout & wipe
 */
class SecureAuthStore(context: Context) {
    private val prefs: SharedPreferences

    init {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        prefs = EncryptedSharedPreferences.create(
            context,
            "sb1_secure_auth",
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

    var tenantDomain: String
        get() = prefs.getString("tenant_domain", "express.stonebridgeone.local") ?: "express.stonebridgeone.local"
        set(value) = prefs.edit().putString("tenant_domain", value.trim().lowercase()).apply()

    var enablePermitVault: Boolean
        get() = prefs.getBoolean("enable_permit_vault", true)
        set(value) = prefs.edit().putBoolean("enable_permit_vault", value).apply()

    var enableDropBridge: Boolean
        get() = prefs.getBoolean("enable_drop_bridge", true)
        set(value) = prefs.edit().putBoolean("enable_drop_bridge", value).apply()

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

    fun isPinLockedOut(): Boolean {
        val until = prefs.getLong("pin_locked_until_ms", 0L)
        return System.currentTimeMillis() < until
    }

    fun hasValidOfflineSession(): Boolean {
        return !offlineToken.isNullOrBlank() &&
            !userEmail.isNullOrBlank() &&
            System.currentTimeMillis() < offlineExpiresAtMs &&
            !isPinLockedOut()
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
            .putInt("pin_failed_attempts", 0)
            .putLong("pin_locked_until_ms", 0L)
            .apply()
    }

    fun setOfflinePin(pin: String) {
        val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
        val hash = pbkdf2(pin, salt)
        prefs.edit()
            .putString("pin_salt", Base64.encodeToString(salt, Base64.NO_WRAP))
            .putString("pin_hash", Base64.encodeToString(hash, Base64.NO_WRAP))
            .putInt("pin_failed_attempts", 0)
            .putLong("pin_locked_until_ms", 0L)
            .apply()
    }

    fun verifyOfflinePin(pin: String): Boolean {
        if (isPinLockedOut()) return false
        val saltB64 = prefs.getString("pin_salt", null) ?: return false
        val expectedB64 = prefs.getString("pin_hash", null) ?: return false
        val salt = Base64.decode(saltB64, Base64.NO_WRAP)
        val actual = pbkdf2(pin, salt)
        val expected = Base64.decode(expectedB64, Base64.NO_WRAP)
        var diff = if (actual.size == expected.size) 0 else 1
        for (i in actual.indices) {
            if (i < expected.size) diff = diff or (actual[i].toInt() xor expected[i].toInt())
        }
        if (diff == 0) {
            prefs.edit().putInt("pin_failed_attempts", 0).putLong("pin_locked_until_ms", 0L).apply()
            return true
        }
        val attempts = prefs.getInt("pin_failed_attempts", 0) + 1
        if (attempts >= 10) {
            // Wipe offline session after 10 consecutive failed PIN guesses
            clearSession()
            return false
        }
        val lockMs = if (attempts >= 5) System.currentTimeMillis() + 5L * 60L * 1000L else 0L
        prefs.edit().putInt("pin_failed_attempts", attempts).putLong("pin_locked_until_ms", lockMs).apply()
        return false
    }

    fun clearSession() {
        prefs.edit()
            .remove("access_token")
            .remove("offline_token")
            .remove("offline_expires_at_ms")
            .remove("pin_failed_attempts")
            .remove("pin_locked_until_ms")
            .apply()
    }

    private fun pbkdf2(pin: String, salt: ByteArray): ByteArray {
        val spec = PBEKeySpec(pin.toCharArray(), salt, 600_000, 256)
        return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
    }
}
