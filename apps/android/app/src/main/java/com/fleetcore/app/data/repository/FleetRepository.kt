package com.fleetcore.app.data.repository

import android.content.Context
import android.graphics.Color
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import android.provider.Settings
import com.fleetcore.app.data.local.DocumentEntity
import com.fleetcore.app.data.local.FleetCoreDatabase
import com.fleetcore.app.data.local.SecureAuthStore
import com.fleetcore.app.data.local.ServiceModuleEntity
import com.fleetcore.app.data.local.VehicleEntity
import com.fleetcore.app.data.remote.FleetCoreApi
import com.fleetcore.app.data.remote.SsoLoginRequest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class FleetRepository(private val context: Context) {
    private val db = FleetCoreDatabase.getInstance(context)
    private val dao = db.dao()
    val authStore = SecureAuthStore(context)
    private val httpClient = OkHttpClient()

    private fun api(): FleetCoreApi = FleetCoreApi.create(authStore.apiBaseUrl)

    private fun deviceId(): String {
        return Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
            ?: "android-fleet-device"
    }

    /**
     * Online SSO login (Cognito / OIDC authorization code or Dev SSO mode).
     * Automatically falls back to a local demo session only when explicitly requested by user.
     */
    suspend fun loginWithSso(
        provider: String,
        email: String,
        fullName: String,
        authorizationCode: String? = null
    ): Result<Unit> = withContext(Dispatchers.IO) {
        try {
            val resp = api().ssoLogin(
                SsoLoginRequest(
                    provider = provider,
                    email = email,
                    fullName = fullName,
                    authorizationCode = authorizationCode,
                    deviceIdentifier = deviceId()
                )
            )
            authStore.saveSession(
                accessToken = resp.accessToken,
                offlineToken = resp.offlineToken,
                offlineValidDays = resp.offlineValidDays,
                email = resp.user.email,
                fullName = resp.user.fullName
            )
            syncNow(authStore.selectedUnitNumber)
            Result.success(Unit)
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    /**
     * Seeds a rich offline-ready local dataset for field testing when the AWS/Docker backend
     * is not running yet (generates real local PDF permits viewable offline via PdfRenderer).
     */
    suspend fun startOfflineDemoSession(email: String, pin: String) = withContext(Dispatchers.IO) {
        authStore.saveSession(
            accessToken = "offline-demo-access",
            offlineToken = "offline-demo-credential",
            offlineValidDays = 30,
            email = email,
            fullName = "Fleet Driver"
        )
        if (pin.length >= 4) authStore.setOfflinePin(pin)
        seedOfflineSamplesIfEmpty()
        if (authStore.selectedUnitNumber == null) authStore.selectedUnitNumber = "1001"
        authStore.lastSyncLabel = "Offline Demo Ready"
    }

    suspend fun syncNow(unitNumber: String?): Result<String> = withContext(Dispatchers.IO) {
        try {
            val token = authStore.accessToken?.let { "Bearer $it" }
            val bundle = api().syncBundle(token, unitNumber)

            dao.clearModules()
            dao.upsertModules(bundle.modules.map {
                ServiceModuleEntity(
                    id = it.id,
                    slug = it.slug,
                    name = it.name,
                    description = it.description,
                    category = it.category,
                    iconKey = it.iconKey,
                    customIconUrl = it.customIconUrl,
                    colorHex = it.colorHex,
                    sortOrder = it.sortOrder,
                    isRequired = it.isRequired,
                    scope = it.scope
                )
            })

            dao.upsertVehicles(bundle.vehicles.map {
                VehicleEntity(
                    id = it.id,
                    unitNumber = it.unitNumber,
                    vin = it.vin,
                    plateNumber = it.plateNumber,
                    plateState = it.plateState,
                    make = it.make,
                    model = it.model,
                    modelYear = it.modelYear,
                    terminal = it.terminal,
                    status = it.status
                )
            })

            val permitDir = File(context.filesDir, "permits").apply { mkdirs() }
            val docEntities = bundle.documents.map { d ->
                val existing = dao.getDocumentById(d.id)
                var localPath = existing?.localFilePath
                if (d.downloadUrl != null &&
                    (localPath == null || !File(localPath).exists() || existing?.sha256Checksum != d.sha256Checksum)
                ) {
                    localPath = downloadFile(d.downloadUrl, File(permitDir, "${d.id}.pdf"))
                }
                DocumentEntity(
                    id = d.id,
                    vehicleId = d.vehicleId,
                    unitNumber = d.unitNumber,
                    serviceModuleId = d.serviceModuleId,
                    serviceModuleName = d.serviceModuleName ?: "Permit",
                    serviceModuleColor = d.serviceModuleColor ?: "#2563EB",
                    serviceModuleIconKey = d.serviceModuleIconKey ?: "file-text",
                    title = d.title,
                    documentNumber = d.documentNumber,
                    issuingAuthority = d.issuingAuthority,
                    expirationDate = d.expirationDate,
                    daysUntilExpiry = d.daysUntilExpiry,
                    expiryStatus = d.expiryStatus ?: "no_expiry",
                    originalFilename = d.originalFilename,
                    mimeType = d.mimeType,
                    sha256Checksum = d.sha256Checksum,
                    remoteDownloadUrl = d.downloadUrl,
                    localFilePath = localPath
                )
            }
            dao.upsertDocuments(docEntities)

            val label = "Synced " + SimpleDateFormat("MMM d, HH:mm", Locale.US).format(Date())
            authStore.lastSyncLabel = label
            Result.success(label)
        } catch (e: Exception) {
            seedOfflineSamplesIfEmpty()
            Result.failure(e)
        }
    }

    private fun downloadFile(url: String, dest: File): String? {
        return try {
            val req = Request.Builder().url(url).build()
            httpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return null
                resp.body?.byteStream()?.use { input ->
                    FileOutputStream(dest).use { out -> input.copyTo(out) }
                }
                dest.absolutePath
            }
        } catch (_: Exception) {
            null
        }
    }

    suspend fun getModules(): List<ServiceModuleEntity> = withContext(Dispatchers.IO) {
        seedOfflineSamplesIfEmpty()
        dao.getModules()
    }

    suspend fun searchVehicles(query: String): List<VehicleEntity> = withContext(Dispatchers.IO) {
        seedOfflineSamplesIfEmpty()
        if (query.isBlank()) dao.getVehicles().take(120) else dao.searchVehicles(query.trim())
    }

    suspend fun getVehicleByUnit(unitNumber: String): VehicleEntity? = withContext(Dispatchers.IO) {
        dao.searchVehicles(unitNumber).firstOrNull { it.unitNumber == unitNumber }
    }

    suspend fun getDocumentsForUnit(unitNumber: String): List<DocumentEntity> = withContext(Dispatchers.IO) {
        seedOfflineSamplesIfEmpty()
        dao.getDocumentsForUnit(unitNumber)
    }

    suspend fun getDocumentsForModule(moduleId: String, unitNumber: String): List<DocumentEntity> =
        withContext(Dispatchers.IO) {
            dao.getDocumentsForModule(moduleId, unitNumber)
        }

    suspend fun getDocumentById(id: String): DocumentEntity? = withContext(Dispatchers.IO) {
        dao.getDocumentById(id)
    }

    suspend fun seedOfflineSamplesIfEmpty() = withContext(Dispatchers.IO) {
        if (dao.getModules().isNotEmpty()) return@withContext

        val modules = listOf(
            ServiceModuleEntity("m-liab", "auto-liability", "Auto Liability Insurance", "Proof of liability COI", "insurance", "shield-check", null, "#2563EB", 1, true, "both"),
            ServiceModuleEntity("m-cargo", "cargo-insurance", "Cargo Insurance", "Motor truck cargo COI", "insurance", "lock", null, "#4F46E5", 2, true, "fleet"),
            ServiceModuleEntity("m-irp", "irp-cab-card", "IRP Cab Card", "Apportioned registration", "registration", "id-card", null, "#059669", 3, true, "vehicle"),
            ServiceModuleEntity("m-ifta", "ifta-license", "IFTA License", "Fuel tax license copy", "permits", "fuel", null, "#D97706", 4, true, "fleet"),
            ServiceModuleEntity("m-dot", "dot-inspection", "DOT Annual Inspection", "FMCSA annual report", "safety", "clipboard-check", null, "#DC2626", 5, true, "vehicle"),
            ServiceModuleEntity("m-2290", "hvut-2290", "IRS Form 2290", "Stamped Schedule 1", "permits", "receipt", null, "#7C3AED", 6, true, "vehicle"),
            ServiceModuleEntity("m-state", "state-permits", "State Permits", "KY / NY / NM / OR permits", "permits", "map-pin", null, "#0891B2", 7, false, "vehicle"),
            ServiceModuleEntity("m-eld", "eld-manual", "ELD Cab Manual", "FMCSA instruction sheet", "eld_dot", "radio", null, "#0F172A", 8, true, "fleet")
        )
        dao.upsertModules(modules)

        val makes = listOf("Freightliner" to "Cascadia", "Kenworth" to "T680", "Peterbilt" to "579", "Volvo" to "VNL 860")
        val terminals = listOf("Chicago Hub", "Dallas Yard", "Atlanta North", "Columbus East")
        val vehicles = (1001..1200).mapIndexed { i, num ->
            val (mk, md) = makes[i % makes.size]
            VehicleEntity(
                id = "v-$num",
                unitNumber = num.toString(),
                vin = "1FUJGLDR${(10000000 + i).toString().padStart(9, '0')}".take(17),
                plateNumber = "FCIL$num",
                plateState = if (i % 2 == 0) "IL" else "TX",
                make = mk,
                model = md,
                modelYear = 2022 + (i % 4),
                terminal = terminals[i % terminals.size],
                status = if (i % 29 == 0) "maintenance" else "active"
            )
        }
        dao.upsertVehicles(vehicles)

        val permitDir = File(context.filesDir, "permits").apply { mkdirs() }
        val sampleDocs = listOf(
            createSampleDoc(permitDir, "d-liab", null, null, "m-liab", "Auto Liability Insurance", "#2563EB", "shield-check", "Fleet Auto Liability COI 2026", "POL-8829410", "Great West Casualty", "2027-02-15", 54, "valid"),
            createSampleDoc(permitDir, "d-cargo", null, null, "m-cargo", "Cargo Insurance", "#4F46E5", "lock", "Motor Truck Cargo Certificate", "CRG-554102", "Progressive Commercial", "2027-01-06", 14, "expiring_soon"),
            createSampleDoc(permitDir, "d-ifta", null, null, "m-ifta", "IFTA License", "#D97706", "fuel", "IFTA Master License 2026", "IFTA-IL-2026", "Illinois Dept. of Revenue", "2026-12-31", 8, "expiring_soon"),
            createSampleDoc(permitDir, "d-eld", null, null, "m-eld", "ELD Cab Manual", "#0F172A", "radio", "FMCSA ELD Driver Instruction Sheet", "ELD-REV-4", "Fleet Core Safety", null, null, "no_expiry"),
            createSampleDoc(permitDir, "d-irp-1001", "v-1001", "1001", "m-irp", "IRP Cab Card", "#059669", "id-card", "IRP Cab Card — Unit #1001", "IRP-1001-26", "Secretary of State", "2027-06-30", 189, "valid"),
            createSampleDoc(permitDir, "d-dot-1001", "v-1001", "1001", "m-dot", "DOT Annual Inspection", "#DC2626", "clipboard-check", "DOT Annual Inspection — Unit #1001", "DOT-1001-A", "Certified Shop #14", "2026-12-28", 5, "critical"),
            createSampleDoc(permitDir, "d-2290-1001", "v-1001", "1001", "m-2290", "IRS Form 2290", "#7C3AED", "receipt", "IRS 2290 Schedule 1 — Unit #1001", "2290-1001", "Internal Revenue Service", "2027-06-30", 189, "valid")
        )
        dao.upsertDocuments(sampleDocs)
    }

    private fun createSampleDoc(
        dir: File,
        id: String,
        vehicleId: String?,
        unitNumber: String?,
        moduleId: String,
        moduleName: String,
        moduleColor: String,
        moduleIconKey: String,
        title: String,
        docNumber: String,
        authority: String,
        expDate: String?,
        daysLeft: Int?,
        status: String
    ): DocumentEntity {
        val file = File(dir, "$id.pdf")
        if (!file.exists()) {
            val pdf = PdfDocument()
            val page = pdf.startPage(PdfDocument.PageInfo.Builder(612, 792, 1).create())
            val c = page.canvas
            c.drawColor(Color.WHITE)

            val headerPaint = Paint().apply { color = Color.parseColor(moduleColor) }
            c.drawRect(0f, 0f, 612f, 110f, headerPaint)

            val titlePaint = Paint().apply {
                color = Color.WHITE
                textSize = 24f
                isFakeBoldText = true
                isAntiAlias = true
            }
            c.drawText("FLEET CORE DIGITAL PERMIT", 36f, 52f, titlePaint)
            titlePaint.textSize = 15f
            titlePaint.isFakeBoldText = false
            c.drawText(moduleName.uppercase(Locale.US), 36f, 82f, titlePaint)

            val bodyPaint = Paint().apply {
                color = Color.parseColor("#0F172A")
                textSize = 16f
                isAntiAlias = true
            }
            var y = 175f
            c.drawText("Document: $title", 36f, y, bodyPaint); y += 36f
            c.drawText("Document #: $docNumber", 36f, y, bodyPaint); y += 36f
            c.drawText("Issuing Authority: $authority", 36f, y, bodyPaint); y += 36f
            c.drawText("Assigned Unit: ${unitNumber?.let { "#$it" } ?: "Fleet-Wide"}", 36f, y, bodyPaint); y += 36f
            c.drawText("Expiration Date: ${expDate ?: "Does Not Expire"}", 36f, y, bodyPaint); y += 36f
            c.drawText("Offline Cache Status: VERIFIED LOCAL COPY", 36f, y, bodyPaint); y += 64f

            val notePaint = Paint().apply {
                color = Color.parseColor("#475569")
                textSize = 12f
                isAntiAlias = true
            }
            c.drawText("Electronic display compliant for roadside inspection (49 CFR 390.32).", 36f, y, notePaint)
            c.drawText("Sample permit generated locally for offline preview & testing.", 36f, y + 22f, notePaint)

            pdf.finishPage(page)
            FileOutputStream(file).use { pdf.writeTo(it) }
            pdf.close()
        }

        return DocumentEntity(
            id = id,
            vehicleId = vehicleId,
            unitNumber = unitNumber,
            serviceModuleId = moduleId,
            serviceModuleName = moduleName,
            serviceModuleColor = moduleColor,
            serviceModuleIconKey = moduleIconKey,
            title = title,
            documentNumber = docNumber,
            issuingAuthority = authority,
            expirationDate = expDate,
            daysUntilExpiry = daysLeft,
            expiryStatus = status,
            originalFilename = "$id.pdf",
            mimeType = "application/pdf",
            sha256Checksum = "local-sample",
            remoteDownloadUrl = null,
            localFilePath = file.absolutePath
        )
    }
}
