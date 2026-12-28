import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { z } from 'zod';
import { query, checkDbHealth } from '@fleet-core/db';
import {
  DOCUMENTS_BUCKET,
  createPresignedDownloadUrl,
  createPresignedUploadUrl,
  uploadBufferToS3,
  deleteObjectFromS3,
  checkS3Health,
} from '@fleet-core/s3';
import { computeDaysUntilExpiry, computeExpiryStatus } from '@fleet-core/shared';

const app = express();
app.use(cors());
app.use(express.json({ limit: '5mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }, // 25 MB max per permit scan/PDF
});

const PORT = Number(process.env.DOCUMENT_SERVICE_PORT || 8083);

app.get('/health', async (_req, res) => {
  const [dbOk, s3Ok] = await Promise.all([checkDbHealth(), checkS3Health(DOCUMENTS_BUCKET)]);
  res.status(dbOk ? 200 : 503).json({
    service: 'document-service',
    db: dbOk ? 'connected' : 'error',
    s3: s3Ok ? 'connected' : 'degraded',
    bucket: DOCUMENTS_BUCKET,
  });
});

async function getDefaultOrgId(): Promise<string> {
  const res = await query<{ id: string }>(`SELECT id FROM organizations LIMIT 1`);
  if (!res.rowCount) throw new Error('Organization not seeded');
  return res.rows[0].id;
}

function mapDocRow(row: any, downloadUrl?: string) {
  const expDate = row.expirationDate
    ? typeof row.expirationDate === 'string'
      ? row.expirationDate.slice(0, 10)
      : row.expirationDate.toISOString().slice(0, 10)
    : null;
  const days = computeDaysUntilExpiry(expDate);
  return {
    ...row,
    expirationDate: expDate,
    issuedDate: row.issuedDate
      ? typeof row.issuedDate === 'string'
        ? row.issuedDate.slice(0, 10)
        : row.issuedDate.toISOString().slice(0, 10)
      : null,
    daysUntilExpiry: days,
    expiryStatus: computeExpiryStatus(days),
    downloadUrl,
  };
}

// List documents with filtering (by vehicle, service module, expiry state, search)
app.get('/api/documents', async (req, res) => {
  const orgId = await getDefaultOrgId();
  const vehicleId = String(req.query.vehicleId || '').trim();
  const unitNumber = String(req.query.unitNumber || '').trim();
  const serviceModuleId = String(req.query.serviceModuleId || '').trim();
  const expiryFilter = String(req.query.expiry || '').trim(); // expired | expiring_7 | expiring_30 | valid
  const search = String(req.query.search || '').trim();
  const includeFleet = req.query.includeFleet === 'true';
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize || 50)));
  const offset = (page - 1) * pageSize;

  const where: string[] = ['d.org_id = $1', 'd.is_current = TRUE'];
  const params: unknown[] = [orgId];
  let idx = 2;

  if (vehicleId) {
    where.push(includeFleet ? `(d.vehicle_id = $${idx} OR d.vehicle_id IS NULL)` : `d.vehicle_id = $${idx}`);
    params.push(vehicleId);
    idx++;
  } else if (unitNumber) {
    where.push(includeFleet ? `(v.unit_number = $${idx} OR d.vehicle_id IS NULL)` : `v.unit_number = $${idx}`);
    params.push(unitNumber);
    idx++;
  }
  if (serviceModuleId) {
    where.push(`d.service_module_id = $${idx}`);
    params.push(serviceModuleId);
    idx++;
  }
  if (expiryFilter === 'expired') {
    where.push(`d.expiration_date < CURRENT_DATE`);
  } else if (expiryFilter === 'expiring_7') {
    where.push(`d.expiration_date >= CURRENT_DATE AND d.expiration_date <= CURRENT_DATE + 7`);
  } else if (expiryFilter === 'expiring_30') {
    where.push(`d.expiration_date >= CURRENT_DATE AND d.expiration_date <= CURRENT_DATE + 30`);
  } else if (expiryFilter === 'valid') {
    where.push(`(d.expiration_date > CURRENT_DATE + 30 OR d.expiration_date IS NULL)`);
  }
  if (search) {
    where.push(`(d.title ILIKE $${idx} OR COALESCE(d.document_number,'') ILIKE $${idx} OR COALESCE(v.unit_number,'') ILIKE $${idx})`);
    params.push(`%${search}%`);
    idx++;
  }

  const whereSql = where.join(' AND ');
  const countRes = await query<{ total: number }>(
    `SELECT COUNT(*)::int AS total
     FROM documents d
     LEFT JOIN vehicles v ON v.id = d.vehicle_id
     WHERE ${whereSql}`,
    params,
  );

  const listRes = await query(
    `SELECT
       d.id, d.org_id AS "orgId", d.vehicle_id AS "vehicleId",
       v.unit_number AS "unitNumber",
       d.service_module_id AS "serviceModuleId",
       m.name AS "serviceModuleName",
       m.color_hex AS "serviceModuleColor",
       m.icon_key AS "serviceModuleIconKey",
       d.title, d.document_number AS "documentNumber",
       d.issuing_authority AS "issuingAuthority",
       d.issued_date AS "issuedDate",
       d.expiration_date AS "expirationDate",
       d.s3_bucket AS "s3Bucket",
       d.s3_key AS "s3Key",
       d.original_filename AS "originalFilename",
       d.mime_type AS "mimeType",
       d.file_size_bytes::bigint AS "fileSizeBytes",
       d.sha256_checksum AS "sha256Checksum",
       d.version,
       d.custom_metadata AS "customMetadata",
       d.updated_at AS "updatedAt"
     FROM documents d
     LEFT JOIN vehicles v ON v.id = d.vehicle_id
     JOIN service_modules m ON m.id = d.service_module_id
     WHERE ${whereSql}
     ORDER BY d.expiration_date ASC NULLS LAST, d.updated_at DESC
     LIMIT $${idx} OFFSET $${idx + 1}`,
    [...params, pageSize, offset],
  );

  const items = await Promise.all(
    listRes.rows.map(async (row) => {
      let url: string | undefined;
      try {
        url = await createPresignedDownloadUrl(row.s3Bucket, row.s3Key, 3600);
      } catch {
        url = undefined;
      }
      return mapDocRow(row, url);
    }),
  );

  res.json({
    items,
    page,
    pageSize,
    total: countRes.rows[0].total,
    totalPages: Math.ceil(countRes.rows[0].total / pageSize),
  });
});

// Direct presigned upload URL for large direct-to-S3 uploads
app.post('/api/documents/presign-upload', async (req, res) => {
  const Schema = z.object({
    filename: z.string().min(1),
    mimeType: z.string().min(1),
    vehicleUnitNumber: z.string().optional(),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid presign request' });
    return;
  }
  const orgId = await getDefaultOrgId();
  const safeName = parsed.data.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const scopePath = parsed.data.vehicleUnitNumber
    ? `vehicles/${parsed.data.vehicleUnitNumber}`
    : 'fleet';
  const s3Key = `${orgId}/${scopePath}/${Date.now()}-${safeName}`;
  const uploadUrl = await createPresignedUploadUrl(DOCUMENTS_BUCKET, s3Key, parsed.data.mimeType);
  res.json({ uploadUrl, s3Bucket: DOCUMENTS_BUCKET, s3Key });
});

// Multipart upload (convenient for Admin Portal): stores file in S3/MinIO + writes metadata row
app.post('/api/documents/upload', upload.single('file'), async (req, res) => {
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'No file uploaded' });
    return;
  }
  const orgId = await getDefaultOrgId();
  const serviceModuleId = String(req.body.serviceModuleId || '').trim();
  const title = String(req.body.title || file.originalname).trim();
  const vehicleId = String(req.body.vehicleId || '').trim() || null;
  const documentNumber = String(req.body.documentNumber || '').trim() || null;
  const issuingAuthority = String(req.body.issuingAuthority || '').trim() || null;
  const issuedDate = String(req.body.issuedDate || '').trim() || null;
  const expirationDate = String(req.body.expirationDate || '').trim() || null;

  if (!serviceModuleId) {
    res.status(400).json({ error: 'serviceModuleId is required' });
    return;
  }

  let unitFolder = 'fleet';
  if (vehicleId) {
    const vRes = await query<{ unit_number: string }>(`SELECT unit_number FROM vehicles WHERE id = $1`, [vehicleId]);
    if (vRes.rowCount) unitFolder = `vehicles/${vRes.rows[0].unit_number}`;
  }

  const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
  const s3Key = `${orgId}/${unitFolder}/${Date.now()}-${safeName}`;
  const checksum = crypto.createHash('sha256').update(file.buffer).digest('hex');

  await uploadBufferToS3(DOCUMENTS_BUCKET, s3Key, file.buffer, file.mimetype);

  const inserted = await query(
    `INSERT INTO documents (
       org_id, vehicle_id, service_module_id, title, document_number, issuing_authority,
       issued_date, expiration_date, s3_bucket, s3_key, original_filename, mime_type,
       file_size_bytes, sha256_checksum
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     RETURNING id, title, expiration_date AS "expirationDate", s3_key AS "s3Key"`,
    [
      orgId,
      vehicleId,
      serviceModuleId,
      title,
      documentNumber,
      issuingAuthority,
      issuedDate,
      expirationDate,
      DOCUMENTS_BUCKET,
      s3Key,
      file.originalname,
      file.mimetype,
      file.size,
      checksum,
    ],
  );

  res.status(201).json({ document: inserted.rows[0] });
});

app.get('/api/documents/:id/download', async (req, res) => {
  const result = await query<{ s3_bucket: string; s3_key: string; original_filename: string }>(
    `SELECT s3_bucket, s3_key, original_filename FROM documents WHERE id = $1`,
    [req.params.id],
  );
  if (!result.rowCount) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }
  const row = result.rows[0];
  const url = await createPresignedDownloadUrl(row.s3_bucket, row.s3_key, 3600);
  res.json({ downloadUrl: url, filename: row.original_filename });
});

app.delete('/api/documents/:id', async (req, res) => {
  const existing = await query<{ s3_bucket: string; s3_key: string }>(
    `DELETE FROM documents WHERE id = $1 RETURNING s3_bucket, s3_key`,
    [req.params.id],
  );
  if (existing.rowCount) {
    try {
      await deleteObjectFromS3(existing.rows[0].s3_bucket, existing.rows[0].s3_key);
    } catch {
      // ignore missing S3 object during cleanup
    }
  }
  res.json({ deleted: true });
});

// Mobile Offline Sync Bundle — returns org branding, dynamic service modules/icons,
// full vehicle list (1,000+ truck numbers for offline selector), and documents for the selected unit (+ fleet-wide).
app.get('/api/sync/bundle', async (req, res) => {
  const orgRes = await query(
    `SELECT id, name, slug, primary_color AS "primaryColor", accent_color AS "accentColor",
            logo_url AS "logoUrl",
            COALESCE(enable_permit_book, TRUE) AS "enablePermitBook",
            COALESCE(enable_trips_bol, TRUE) AS "enableTripsBol",
            COALESCE(geofence_radius_miles, 0.5)::float AS "geofenceRadiusMiles",
            COALESCE(geofence_dwell_minutes, 5)::int AS "geofenceDwellMinutes",
            COALESCE(geofence_checkout_debounce_minutes, 3)::int AS "geofenceCheckoutDebounceMinutes",
            COALESCE(geofence_battery_mode, 'balanced') AS "geofenceBatteryMode"
     FROM organizations LIMIT 1`,
  );
  if (!orgRes.rowCount) {
    res.status(404).json({ error: 'Organization not seeded' });
    return;
  }
  const org = orgRes.rows[0];
  const unitNumber = String(req.query.unitNumber || '').trim();

  const [modulesRes, vehiclesRes, docsRes] = await Promise.all([
    query(
      `SELECT
         id, org_id AS "orgId", slug, name, description, category,
         icon_key AS "iconKey", custom_icon_url AS "customIconUrl",
         color_hex AS "colorHex", sort_order AS "sortOrder",
         is_required AS "isRequired", has_expiration AS "hasExpiration",
         reminder_lead_days AS "reminderLeadDays",
         enabled_in_mobile AS "enabledInMobile", scope,
         metadata_schema AS "metadataSchema", updated_at AS "updatedAt"
       FROM service_modules
       WHERE org_id = $1 AND enabled_in_mobile = TRUE
       ORDER BY sort_order ASC, name ASC`,
      [org.id],
    ),
    query(
      `SELECT
         id, org_id AS "orgId", unit_number AS "unitNumber", vin,
         plate_number AS "plateNumber", plate_state AS "plateState",
         vehicle_type AS "vehicleType", make, model, model_year AS "modelYear",
         terminal, status, updated_at AS "updatedAt"
       FROM vehicles WHERE org_id = $1
       ORDER BY unit_number ASC`,
      [org.id],
    ),
    unitNumber
      ? query(
          `SELECT
             d.id, d.org_id AS "orgId", d.vehicle_id AS "vehicleId",
             v.unit_number AS "unitNumber", d.service_module_id AS "serviceModuleId",
             m.name AS "serviceModuleName", m.color_hex AS "serviceModuleColor",
             m.icon_key AS "serviceModuleIconKey", d.title,
             d.document_number AS "documentNumber", d.issuing_authority AS "issuingAuthority",
             d.issued_date AS "issuedDate", d.expiration_date AS "expirationDate",
             d.s3_bucket AS "s3Bucket", d.s3_key AS "s3Key",
             d.original_filename AS "originalFilename", d.mime_type AS "mimeType",
             d.file_size_bytes::bigint AS "fileSizeBytes",
             d.sha256_checksum AS "sha256Checksum", d.version,
             d.custom_metadata AS "customMetadata", d.updated_at AS "updatedAt"
           FROM documents d
           LEFT JOIN vehicles v ON v.id = d.vehicle_id
           JOIN service_modules m ON m.id = d.service_module_id
           WHERE d.org_id = $1 AND d.is_current = TRUE
             AND (v.unit_number = $2 OR d.vehicle_id IS NULL)
           ORDER BY m.sort_order ASC, d.expiration_date ASC NULLS LAST`,
          [org.id, unitNumber],
        )
      : query(
          `SELECT
             d.id, d.org_id AS "orgId", d.vehicle_id AS "vehicleId",
             NULL::text AS "unitNumber", d.service_module_id AS "serviceModuleId",
             m.name AS "serviceModuleName", m.color_hex AS "serviceModuleColor",
             m.icon_key AS "serviceModuleIconKey", d.title,
             d.document_number AS "documentNumber", d.issuing_authority AS "issuingAuthority",
             d.issued_date AS "issuedDate", d.expiration_date AS "expirationDate",
             d.s3_bucket AS "s3Bucket", d.s3_key AS "s3Key",
             d.original_filename AS "originalFilename", d.mime_type AS "mimeType",
             d.file_size_bytes::bigint AS "fileSizeBytes",
             d.sha256_checksum AS "sha256Checksum", d.version,
             d.custom_metadata AS "customMetadata", d.updated_at AS "updatedAt"
           FROM documents d
           JOIN service_modules m ON m.id = d.service_module_id
           WHERE d.org_id = $1 AND d.is_current = TRUE AND d.vehicle_id IS NULL
           ORDER BY m.sort_order ASC`,
          [org.id],
        ),
  ]);

  const docs = await Promise.all(
    docsRes.rows.map(async (row) => {
      let downloadUrl: string | undefined;
      try {
        downloadUrl = await createPresignedDownloadUrl(row.s3Bucket, row.s3Key, 3600);
      } catch {
        downloadUrl = undefined;
      }
      return mapDocRow(row, downloadUrl);
    }),
  );

  res.json({
    serverTime: new Date().toISOString(),
    organization: org,
    modules: modulesRes.rows,
    vehicles: vehiclesRes.rows,
    documents: docs,
  });
});

app.listen(PORT, () => {
  console.log(`[document-service] listening on :${PORT}`);
});
