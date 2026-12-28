package com.fleetcore.app.data.local

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase

@Entity(tableName = "service_modules")
data class ServiceModuleEntity(
    @PrimaryKey val id: String,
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

@Entity(tableName = "vehicles")
data class VehicleEntity(
    @PrimaryKey val id: String,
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

@Entity(tableName = "documents")
data class DocumentEntity(
    @PrimaryKey val id: String,
    val vehicleId: String?,
    val unitNumber: String?,
    val serviceModuleId: String,
    val serviceModuleName: String,
    val serviceModuleColor: String,
    val serviceModuleIconKey: String,
    val title: String,
    val documentNumber: String?,
    val issuingAuthority: String?,
    val expirationDate: String?,
    val daysUntilExpiry: Int?,
    val expiryStatus: String,
    val originalFilename: String,
    val mimeType: String,
    val sha256Checksum: String,
    val remoteDownloadUrl: String?,
    val localFilePath: String?
)

@Dao
interface FleetCoreDao {
    @Query("SELECT * FROM service_modules ORDER BY sortOrder ASC, name ASC")
    suspend fun getModules(): List<ServiceModuleEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertModules(items: List<ServiceModuleEntity>)

    @Query("DELETE FROM service_modules")
    suspend fun clearModules()

    @Query("SELECT * FROM vehicles ORDER BY unitNumber ASC")
    suspend fun getVehicles(): List<VehicleEntity>

    @Query("SELECT * FROM vehicles WHERE unitNumber LIKE '%' || :q || '%' OR IFNULL(vin,'') LIKE '%' || :q || '%' OR IFNULL(plateNumber,'') LIKE '%' || :q || '%' ORDER BY unitNumber ASC LIMIT 100")
    suspend fun searchVehicles(q: String): List<VehicleEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertVehicles(items: List<VehicleEntity>)

    @Query("SELECT * FROM documents WHERE vehicleId IS NULL OR unitNumber = :unitNumber ORDER BY expirationDate ASC")
    suspend fun getDocumentsForUnit(unitNumber: String): List<DocumentEntity>

    @Query("SELECT * FROM documents WHERE serviceModuleId = :moduleId AND (vehicleId IS NULL OR unitNumber = :unitNumber) ORDER BY expirationDate ASC")
    suspend fun getDocumentsForModule(moduleId: String, unitNumber: String): List<DocumentEntity>

    @Query("SELECT * FROM documents WHERE id = :id LIMIT 1")
    suspend fun getDocumentById(id: String): DocumentEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertDocuments(items: List<DocumentEntity>)
}

@Database(
    entities = [ServiceModuleEntity::class, VehicleEntity::class, DocumentEntity::class],
    version = 1,
    exportSchema = false
)
abstract class FleetCoreDatabase : RoomDatabase() {
    abstract fun dao(): FleetCoreDao

    companion object {
        @Volatile
        private var instance: FleetCoreDatabase? = null

        fun getInstance(context: Context): FleetCoreDatabase {
            return instance ?: synchronized(this) {
                instance ?: Room.databaseBuilder(
                    context.applicationContext,
                    FleetCoreDatabase::class.java,
                    "fleet_core_offline.db"
                ).fallbackToDestructiveMigration().build().also { instance = it }
            }
        }
    }
}
