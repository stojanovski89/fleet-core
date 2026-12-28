package com.fleetcore.app.data.remote

import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.Query

data class SsoLoginRequest(
    val provider: String = "dev",
    val email: String? = null,
    val fullName: String? = null,
    val role: String = "driver",
    val authorizationCode: String? = null,
    val deviceIdentifier: String,
    val appVersion: String = "1.0.0"
)

data class SsoUserDto(
    val id: String,
    val email: String,
    val fullName: String,
    val role: String,
    val orgName: String?
)

data class SsoLoginResponse(
    val accessToken: String,
    val offlineToken: String,
    val offlineValidDays: Int,
    val user: SsoUserDto
)

data class ServiceModuleDto(
    val id: String,
    val slug: String,
    val name: String,
    val description: String?,
    val category: String,
    val iconKey: String,
    val customIconUrl: String?,
    val colorHex: String,
    val sortOrder: Int,
    val isRequired: Boolean,
    val scope: String
)

data class VehicleDto(
    val id: String,
    val unitNumber: String,
    val vin: String?,
    val plateNumber: String?,
    val plateState: String?,
    val make: String?,
    val model: String?,
    val modelYear: Int?,
    val terminal: String?,
    val status: String
)

data class DocumentDto(
    val id: String,
    val vehicleId: String?,
    val unitNumber: String?,
    val serviceModuleId: String,
    val serviceModuleName: String?,
    val serviceModuleColor: String?,
    val serviceModuleIconKey: String?,
    val title: String,
    val documentNumber: String?,
    val issuingAuthority: String?,
    val expirationDate: String?,
    val daysUntilExpiry: Int?,
    val expiryStatus: String?,
    val originalFilename: String,
    val mimeType: String,
    val sha256Checksum: String,
    val downloadUrl: String?
)

data class MobileSyncResponse(
    val serverTime: String,
    val modules: List<ServiceModuleDto>,
    val vehicles: List<VehicleDto>,
    val documents: List<DocumentDto>
)

interface FleetCoreApi {
    @POST("api/auth/sso/login")
    suspend fun ssoLogin(@Body body: SsoLoginRequest): SsoLoginResponse

    @GET("api/sync/bundle")
    suspend fun syncBundle(
        @Header("Authorization") auth: String?,
        @Query("unitNumber") unitNumber: String?
    ): MobileSyncResponse

    companion object {
        fun create(baseUrl: String): FleetCoreApi {
            val normalized = if (baseUrl.endsWith("/")) baseUrl else "$baseUrl/"
            return Retrofit.Builder()
                .baseUrl(normalized)
                .addConverterFactory(GsonConverterFactory.create())
                .build()
                .create(FleetCoreApi::class.java)
        }
    }
}
