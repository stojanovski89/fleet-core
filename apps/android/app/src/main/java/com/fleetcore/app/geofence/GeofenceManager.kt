package com.fleetcore.app.geofence

import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Battery-friendly geofence dwell state machine.
 * Thresholds are fetched from Fleet Core backend on sync and can be
 * reconfigured live via the Jenkins `fleet-core-geofence-config` job.
 *
 * Default: radius = 0.5 miles, dwellWait = 5 minutes (prevents highway pass-by false check-ins).
 */
data class GeofenceConfig(
    val radiusMiles: Double = 0.5,
    val dwellWaitMinutes: Int = 5,
    val checkoutDebounceMinutes: Int = 3,
    val batteryMode: String = "balanced"
)

class GeofenceDwellTracker(var config: GeofenceConfig = GeofenceConfig()) {
    private var enteredAtMs: Long? = null
    private var exitedAtMs: Long? = null
    var isCheckedIn: Boolean = false
        private set

    /** Returns an event name only when state transitions are confirmed. */
    fun onLocationUpdate(
        currentLat: Double,
        currentLng: Double,
        targetLat: Double,
        targetLng: Double,
        nowMs: Long
    ): String? {
        val distanceMiles = haversineMiles(currentLat, currentLng, targetLat, targetLng)
        val inside = distanceMiles <= config.radiusMiles

        return if (inside) {
            exitedAtMs = null
            if (isCheckedIn) return null
            val enterTs = enteredAtMs ?: run {
                enteredAtMs = nowMs
                return "ENTER"
            }
            val waitedMinutes = (nowMs - enterTs) / 60_000.0
            if (waitedMinutes >= config.dwellWaitMinutes) {
                isCheckedIn = true
                "DWELL_CHECKIN"
            } else {
                null
            }
        } else {
            if (!isCheckedIn) {
                val hadEnter = enteredAtMs != null
                enteredAtMs = null
                return if (hadEnter) "IGNORED_PASSBY" else null
            }
            val exitTs = exitedAtMs ?: run {
                exitedAtMs = nowMs
                return null
            }
            val outsideMinutes = (nowMs - exitTs) / 60_000.0
            if (outsideMinutes >= config.checkoutDebounceMinutes) {
                isCheckedIn = false
                enteredAtMs = null
                exitedAtMs = null
                "EXIT_CHECKOUT"
            } else {
                null
            }
        }
    }

    companion object {
        fun haversineMiles(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
            val r = 3958.8 // Earth radius in miles
            val dLat = Math.toRadians(lat2 - lat1)
            val dLon = Math.toRadians(lon2 - lon1)
            val a = sin(dLat / 2) * sin(dLat / 2) +
                cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) *
                sin(dLon / 2) * sin(dLon / 2)
            return r * 2 * atan2(sqrt(a), sqrt(1 - a))
        }
    }
}
