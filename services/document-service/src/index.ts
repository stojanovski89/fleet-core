import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { z } from 'zod';
import { checkDbHealth, withPlatformTx, withTenantTx } from '@fleet-core/db';
import {
  DOCUMENTS_BUCKET,
  buildTenantS3Key,
  createPresignedDownloadUrl,
  createPresignedUploadUrl,
  uploadBufferToS3,
  deleteObjectFromS3,
  checkS3Health,
} from '@fleet-core/s3';
import {
  computeDaysUntilExpiry,
  computeExpiryStatus,
  requireTenantContext,
  validateUploadMagicBytes,
  classifyPaperRequirement,
  signDocumentDigest,
  verifyDocumentDigest,
  hashPassword,
  verifyPassword,
  type TenantRequestContext,
} from '@fleet-core/shared';

const app = express();
app.disable('x-powered-by');
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '5mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }, // 25 MB max per compliance scan/PDF
});

const PORT = Number(process.env.DOCUMENT_SERVICE_PORT || 8083);

app.get('/health', async (_req, res) => {
  const [dbOk, s3Ok] = await Promise.all([checkDbHealth(), checkS3Health(DOCUMENTS_BUCKET)]);
  res.status(dbOk ? 200 : 503).json({
    service: 'document-service',
    app: 'Permit Vault',
    db: dbOk ? 'connected' : 'error',
    s3: s3Ok ? 'connected' : 'degraded',
    bucket: DOCUMENTS_BUCKET,
  });
});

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
    signatureValid: row.documentSignature
      ? verifyDocumentDigest(row.orgId, row.id, row.sha256Checksum, row.documentSignature)
      : false,
    downloadUrl,
  };
}

const permitVaultGuard = requireTenantContext({ requiredApp: 'permit_vault' });
const permitVaultWriteGuard = requireTenantContext({
  requiredApp: 'permit_vault',
  allowedRoles: ['tenant_admin', 'fleet_manager', 'compliance_officer'],
});

// ---------------------------------------------------------------------------
// 1. List Permit Vault Documents (Strictly Tenant-Isolated via RLS)
// ---------------------------------------------------------------------------
app.get('/api/documents', permitVaultGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const vehicleId = String(req.query.vehicleId || '').trim();
  const unitNumber = String(req.query.unitNumber || '').trim();
  const serviceModuleId = String(req.query.serviceModuleId || '').trim();
  const expiryFilter = String(req.query.expiry || '').trim();
  const search = String(req.query.search || '').trim();
  const includeFleet = req.query.includeFleet === 'true';
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize || 50)));
  const offset = (page - 1) * pageSize;

  const where: string[] = ['d.org_id = $1', 'd.is_current = TRUE'];
  const params: unknown[] = [ctx.orgId];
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
    where.push(`d.service_module_id = $${idx++}`);
    params.push(serviceModuleId);
  }
  if (expiryFilter === 'expired') where.push(`d.expiration_date < CURRENT_DATE`);
  else if (expiryFilter === 'expiring_7') where.push(`d.expiration_date >= CURRENT_DATE AND d.expiration_date <= CURRENT_DATE + 7`);
  else if (expiryFilter === 'expiring_30') where.push(`d.expiration_date >= CURRENT_DATE AND d.expiration_date <= CURRENT_DATE + 30`);
  else if (expiryFilter === 'paper_required') where.push(`d.paper_required = TRUE`);
  else if (expiryFilter === 'valid') where.push(`(d.expiration_date > CURRENT_DATE + 30 OR d.expiration_date IS NULL)`);

  if (search) {
    where.push(`(d.title ILIKE $${idx} OR COALESCE(d.document_number,'') ILIKE $${idx} OR COALESCE(v.unit_number,'') ILIKE $${idx})`);
    params.push(`%${search}%`);
    idx++;
  }

  const whereSql = where.join(' AND ');
  const { total, rows } = await withTenantTx(ctx.orgId, async (client) => {
    const countRes = await client.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM documents d LEFT JOIN vehicles v ON v.id = d.vehicle_id WHERE ${whereSql}`,
      params,
    );
    const listRes = await client.query(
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
         d.paper_required AS "paperRequired",
         d.paper_requirement_reason AS "paperRequirementReason",
         d.document_signature AS "documentSignature",
         d.regulatory_category AS "regulatoryCategory",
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
    return { total: countRes.rows[0].total, rows: listRes.rows };
  });

  const items = await Promise.all(
    rows.map(async (row) => {
      let url: string | undefined;
      try {
        url = await createPresignedDownloadUrl(row.s3Bucket, row.s3Key, 180, row.originalFilename);
      } catch {
        url = undefined;
      }
      return mapDocRow(row, url);
    }),
  );

  res.json({ items, page, pageSize, total, totalPages: Math.ceil(total / pageSize) });
});

// Presigned direct-to-S3 upload strictly scoped under tenants/<slug>/permit_vault/...
app.post('/api/documents/presign-upload', permitVaultWriteGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const Schema = z.object({
    filename: z.string().min(1),
    mimeType: z.enum(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']),
    vehicleUnitNumber: z.string().optional(),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid presign request (only PDF, PNG, JPEG, WebP permitted)' });
    return;
  }
  const scopePath = parsed.data.vehicleUnitNumber ? `vehicles/${parsed.data.vehicleUnitNumber}` : 'fleet';
  const s3Key = buildTenantS3Key(ctx.orgSlug, 'permit_vault', scopePath, parsed.data.filename);
  const uploadUrl = await createPresignedUploadUrl(DOCUMENTS_BUCKET, s3Key, parsed.data.mimeType, 300);
  res.json({ uploadUrl, s3Bucket: DOCUMENTS_BUCKET, s3Key });
});

// ---------------------------------------------------------------------------
// 2. Hardened Multipart Upload (Magic-Byte Check + S3 Quota + 49 CFR § 390.32 + Signature)
// ---------------------------------------------------------------------------
app.post('/api/documents/upload', permitVaultWriteGuard, upload.single('file'), async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'No file uploaded' });
    return;
  }

  // Validate real binary file signature (prevents fake MIME / executable upload)
  const check = validateUploadMagicBytes(file.buffer, ['pdf', 'png', 'jpeg', 'webp']);
  if (!check.valid || !check.detectedMime) {
    res.status(400).json({ error: check.error || 'Unsupported file type' });
    return;
  }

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

  // Enforce tenant S3 storage quota BEFORE uploading
  const quotaOk = await withPlatformTx(async (client) => {
    const q = await client.query<{ s3_quota_gb: string; s3_used_bytes: string }>(
      `SELECT s3_quota_gb, s3_used_bytes FROM organizations WHERE id = $1`,
      [ctx.orgId],
    );
    if (!q.rowCount) return false;
    const limitBytes = Number(q.rows[0].s3_quota_gb) * 1024 * 1024 * 1024;
    const usedBytes = Number(q.rows[0].s3_used_bytes);
    return usedBytes + file.size <= limitBytes;
  });
  if (!quotaOk) {
    res.status(413).json({ error: 'Tenant S3 storage quota exceeded. Upgrade storage in stoneBridgeOne Control.' });
    return;
  }

  const { unitFolder, modRow } = await withTenantTx(ctx.orgId, async (client) => {
    let folder = 'fleet';
    if (vehicleId) {
      const vRes = await client.query<{ unit_number: string }>(
        `SELECT unit_number FROM vehicles WHERE id = $1 AND org_id = $2`,
        [vehicleId, ctx.orgId],
      );
      if (!vRes.rowCount) throw new Error('VEHICLE_NOT_FOUND');
      folder = `vehicles/${vRes.rows[0].unit_number}`;
    }
    const mRes = await client.query<{ id: string; slug: string; name: string }>(
      `SELECT id, slug, name FROM service_modules WHERE id = $1 AND org_id = $2`,
      [serviceModuleId, ctx.orgId],
    );
    if (!mRes.rowCount) throw new Error('MODULE_NOT_FOUND');
    return { unitFolder: folder, modRow: mRes.rows[0] };
  }).catch((err) => {
    if (err.message === 'VEHICLE_NOT_FOUND') res.status(404).json({ error: 'Vehicle not found in your organization' });
    else if (err.message === 'MODULE_NOT_FOUND') res.status(404).json({ error: 'Service module not found in your organization' });
    else throw err;
    return null as any;
  });
  if (!modRow) return;

  const s3Key = buildTenantS3Key(ctx.orgSlug, 'permit_vault', unitFolder, file.originalname);
  const checksum = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const regulatory = classifyPaperRequirement({
    moduleSlug: modRow.slug,
    moduleName: modRow.name,
    title,
  });

  await uploadBufferToS3(DOCUMENTS_BUCKET, s3Key, file.buffer, check.detectedMime);

  const inserted = await withTenantTx(ctx.orgId, async (client) => {
    const docId = crypto.randomUUID();
    const docSignature = signDocumentDigest(ctx.orgId, docId, checksum);
    const r = await client.query(
      `INSERT INTO documents (
         id, org_id, vehicle_id, service_module_id, title, document_number, issuing_authority,
         issued_date, expiration_date, s3_bucket, s3_key, original_filename, mime_type,
         file_size_bytes, sha256_checksum, uploaded_by,
         paper_required, paper_requirement_reason, document_signature, regulatory_category
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
       RETURNING id, title, expiration_date AS "expirationDate", s3_key AS "s3Key",
                 paper_required AS "paperRequired", paper_requirement_reason AS "paperRequirementReason",
                 document_signature AS "documentSignature"`,
      [
        docId, ctx.orgId, vehicleId, serviceModuleId, title, documentNumber, issuingAuthority,
        issuedDate, expirationDate, DOCUMENTS_BUCKET, s3Key, file.originalname, check.detectedMime,
        file.size, checksum, ctx.sub,
        regulatory.paperRequired, regulatory.reason, docSignature, regulatory.regulatoryCategory,
      ],
    );
    await client.query(
      `INSERT INTO audit_logs (org_id, actor_email, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'document_uploaded', 'document', $3, $4::jsonb)`,
      [ctx.orgId, ctx.email, docId, JSON.stringify({ title, paperRequired: regulatory.paperRequired, size: file.size })],
    );
    return r.rows[0];
  });

  await withPlatformTx(async (client) => {
    await client.query(`UPDATE organizations SET s3_used_bytes = s3_used_bytes + $2 WHERE id = $1`, [ctx.orgId, file.size]);
  });

  res.status(201).json({ document: inserted });
});

app.get('/api/documents/:id/download', permitVaultGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const row = await withTenantTx(ctx.orgId, async (client) => {
    const r = await client.query<{ s3_bucket: string; s3_key: string; original_filename: string }>(
      `SELECT s3_bucket, s3_key, original_filename FROM documents WHERE id = $1 AND org_id = $2`,
      [req.params.id, ctx.orgId],
    );
    return r.rows[0] || null;
  });
  if (!row) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }
  const url = await createPresignedDownloadUrl(row.s3_bucket, row.s3_key, 180, row.original_filename);
  res.json({ downloadUrl: url, filename: row.original_filename, expiresInSeconds: 180 });
});

app.delete('/api/documents/:id', permitVaultWriteGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const deleted = await withTenantTx(ctx.orgId, async (client) => {
    const existing = await client.query<{ s3_bucket: string; s3_key: string; file_size_bytes: string }>(
      `DELETE FROM documents WHERE id = $1 AND org_id = $2 RETURNING s3_bucket, s3_key, file_size_bytes`,
      [req.params.id, ctx.orgId],
    );
    if (existing.rowCount) {
      await client.query(
        `INSERT INTO audit_logs (org_id, actor_email, action, entity_type, entity_id)
         VALUES ($1, $2, 'document_deleted', 'document', $3)`,
        [ctx.orgId, ctx.email, req.params.id],
      );
    }
    return existing.rows[0] || null;
  });
  if (deleted) {
    await deleteObjectFromS3(deleted.s3_bucket, deleted.s3_key).catch(() => {});
    await withPlatformTx(async (client) => {
      await client.query(
        `UPDATE organizations SET s3_used_bytes = GREATEST(0, s3_used_bytes - $2) WHERE id = $1`,
        [ctx.orgId, Number(deleted.file_size_bytes || 0)],
      );
    });
  }
  res.json({ deleted: true });
});

// ---------------------------------------------------------------------------
// 3. Tamper-Evident Roadside Verification Pass (Unique Permit Vault Differentiator!)
//    PIN-locked, time-limited, read-only, cryptographically signed manifest
// ---------------------------------------------------------------------------
app.post('/api/documents/roadside-pass', permitVaultGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const Schema = z.object({
    unitNumber: z.string().min(1),
    pin: z.string().regex(/^\d{4,6}$/, 'PIN must be 4–6 digits'),
    ttlMinutes: z.number().int().min(15).max(240).default(60),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid unitNumber and 4–6 digit PIN required', details: parsed.error.flatten() });
    return;
  }

  const pass = await withTenantTx(ctx.orgId, async (client) => {
    const vRes = await client.query<{ id: string }>(
      `SELECT id FROM vehicles WHERE org_id = $1 AND unit_number = $2 LIMIT 1`,
      [ctx.orgId, parsed.data.unitNumber],
    );
    const vehicleId = vRes.rows[0]?.id || null;

    const docsRes = await client.query<{ id: string; sha256_checksum: string }>(
      `SELECT d.id, d.sha256_checksum
       FROM documents d
       LEFT JOIN vehicles v ON v.id = d.vehicle_id
       WHERE d.org_id = $1 AND d.is_current = TRUE AND (v.unit_number = $2 OR d.vehicle_id IS NULL)
       ORDER BY d.id ASC`,
      [ctx.orgId, parsed.data.unitNumber],
    );

    const docIds = docsRes.rows.map((r) => r.id);
    const manifestSha = crypto
      .createHash('sha256')
      .update(docsRes.rows.map((r) => `${r.id}:${r.sha256_checksum}`).join('|'))
      .digest('hex');

    const passCode = `SB1-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const manifestSignature = signDocumentDigest(ctx.orgId, passCode, manifestSha);
    const pinHash = hashPassword(parsed.data.pin);

    const ins = await client.query(
      `INSERT INTO roadside_passes (
         org_id, vehicle_id, unit_number, pass_code, pin_hash, document_ids,
         manifest_sha256, manifest_signature, expires_at, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8, NOW() + ($9 || ' minutes')::interval, $10)
       RETURNING id, pass_code AS "passCode", unit_number AS "unitNumber",
                 manifest_sha256 AS "manifestSha256", manifest_signature AS "manifestSignature",
                 expires_at AS "expiresAt"`,
      [
        ctx.orgId, vehicleId, parsed.data.unitNumber, passCode, pinHash, docIds,
        manifestSha, manifestSignature, String(parsed.data.ttlMinutes), ctx.sub,
      ],
    );
    return { ...ins.rows[0], documentCount: docIds.length };
  });

  res.status(201).json({
    pass,
    verifyNote: 'Share passCode + PIN with inspector for tamper-evident read-only verification without unlocking your phone.',
  });
});

// Public read-only verification endpoint (PIN-gated)
app.post('/api/documents/verify-pass', async (req, res) => {
  const Schema = z.object({
    passCode: z.string().min(4),
    pin: z.string().regex(/^\d{4,6}$/),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Pass code and PIN required' });
    return;
  }

  const verified = await withPlatformTx(async (client) => {
    const pRes = await client.query<any>(
      `SELECT rp.*, o.name AS org_name, o.slug AS org_slug
       FROM roadside_passes rp JOIN organizations o ON o.id = rp.org_id
       WHERE rp.pass_code = $1 LIMIT 1`,
      [parsed.data.passCode.trim().toUpperCase()],
    );
    if (!pRes.rowCount) return null;
    const rp = pRes.rows[0];
    if (new Date(rp.expires_at).getTime() < Date.now()) return { expired: true };
    if (!verifyPassword(parsed.data.pin, rp.pin_hash)) return { invalidPin: true };

    const docsRes = await client.query(
      `SELECT d.id, d.org_id AS "orgId", d.title, d.document_number AS "documentNumber",
              d.issuing_authority AS "issuingAuthority", d.expiration_date AS "expirationDate",
              d.paper_required AS "paperRequired", d.paper_requirement_reason AS "paperRequirementReason",
              d.s3_bucket AS "s3Bucket", d.s3_key AS "s3Key", d.original_filename AS "originalFilename",
              d.sha256_checksum AS "sha256Checksum", d.document_signature AS "documentSignature",
              m.name AS "serviceModuleName"
       FROM documents d
       JOIN service_modules m ON m.id = d.service_module_id
       WHERE d.org_id = $1 AND d.id = ANY($2::uuid[])`,
      [rp.org_id, rp.document_ids],
    );

    await client.query(
      `UPDATE roadside_passes SET verified_count = verified_count + 1, last_verified_at = NOW() WHERE id = $1`,
      [rp.id],
    );

    const manifestValid = verifyDocumentDigest(rp.org_id, rp.pass_code, rp.manifest_sha256, rp.manifest_signature);
    const docs = await Promise.all(
      docsRes.rows.map(async (row) => {
        const downloadUrl = await createPresignedDownloadUrl(row.s3Bucket, row.s3Key, 120, row.originalFilename).catch(() => undefined);
        return mapDocRow(row, downloadUrl);
      }),
    );

    return {
      valid: true,
      organization: rp.org_name,
      unitNumber: rp.unit_number,
      passCode: rp.pass_code,
      expiresAt: rp.expires_at,
      manifestSha256: rp.manifest_sha256,
      cryptographicallyVerified: manifestValid,
      documents: docs,
    };
  });

  if (!verified) {
    res.status(404).json({ error: 'Roadside Verification Pass not found' });
    return;
  }
  if ((verified as any).expired) {
    res.status(410).json({ error: 'This Roadside Verification Pass has expired' });
    return;
  }
  if ((verified as any).invalidPin) {
    res.status(401).json({ error: 'Invalid verification PIN' });
    return;
  }
  res.json(verified);
});

// ---------------------------------------------------------------------------
// 4. Mobile Offline Sync Bundle (Tenant-Scoped + Entitlement-Aware!)
// ---------------------------------------------------------------------------
app.get('/api/sync/bundle', requireTenantContext(), async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const unitNumber = String(req.query.unitNumber || '').trim();
  const hasPermitVault = ctx.entitlements.includes('permit_vault');
  const hasDropBridge = ctx.entitlements.includes('drop_bridge');

  const org = await withPlatformTx(async (client) => {
    const r = await client.query(
      `SELECT id, name, slug, portal_domain AS "portalDomain",
              primary_color AS "primaryColor", accent_color AS "accentColor",
              logo_url AS "logoUrl",
              COALESCE(geofence_radius_miles, 0.5)::float AS "geofenceRadiusMiles",
              COALESCE(geofence_dwell_minutes, 5)::int AS "geofenceDwellMinutes",
              COALESCE(geofence_checkout_debounce_minutes, 3)::int AS "geofenceCheckoutDebounceMinutes",
              COALESCE(geofence_battery_mode, 'balanced') AS "geofenceBatteryMode"
       FROM organizations WHERE id = $1 LIMIT 1`,
      [ctx.orgId],
    );
    return r.rows[0] || null;
  });

  if (!org) {
    res.status(404).json({ error: 'Organization not found' });
    return;
  }

  let modules: any[] = [];
  let vehicles: any[] = [];
  let docs: any[] = [];

  if (hasPermitVault) {
    const bundleData = await withTenantTx(ctx.orgId, async (client) => {
      const [modulesRes, vehiclesRes, docsRes] = await Promise.all([
        client.query(
          `SELECT id, org_id AS "orgId", slug, name, description, category,
                  icon_key AS "iconKey", custom_icon_url AS "customIconUrl",
                  color_hex AS "colorHex", sort_order AS "sortOrder",
                  is_required AS "isRequired", has_expiration AS "hasExpiration",
                  reminder_lead_days AS "reminderLeadDays",
                  enabled_in_mobile AS "enabledInMobile", scope,
                  metadata_schema AS "metadataSchema", updated_at AS "updatedAt"
           FROM service_modules WHERE org_id = $1 AND enabled_in_mobile = TRUE
           ORDER BY sort_order ASC, name ASC`,
          [ctx.orgId],
        ),
        client.query(
          `SELECT id, org_id AS "orgId", unit_number AS "unitNumber", vin,
                  plate_number AS "plateNumber", plate_state AS "plateState",
                  vehicle_type AS "vehicleType", make, model, model_year AS "modelYear",
                  terminal, status, updated_at AS "updatedAt"
           FROM vehicles WHERE org_id = $1 ORDER BY unit_number ASC`,
          [ctx.orgId],
        ),
        unitNumber
          ? client.query(
              `SELECT d.id, d.org_id AS "orgId", d.vehicle_id AS "vehicleId",
                      v.unit_number AS "unitNumber", d.service_module_id AS "serviceModuleId",
                      m.name AS "serviceModuleName", m.color_hex AS "serviceModuleColor",
                      m.icon_key AS "serviceModuleIconKey", d.title,
                      d.document_number AS "documentNumber", d.issuing_authority AS "issuingAuthority",
                      d.issued_date AS "issuedDate", d.expiration_date AS "expirationDate",
                      d.paper_required AS "paperRequired", d.paper_requirement_reason AS "paperRequirementReason",
                      d.document_signature AS "documentSignature",
                      d.s3_bucket AS "s3Bucket", d.s3_key AS "s3Key",
                      d.original_filename AS "originalFilename", d.mime_type AS "mimeType",
                      d.file_size_bytes::bigint AS "fileSizeBytes",
                      d.sha256_checksum AS "sha256Checksum", d.version,
                      d.custom_metadata AS "customMetadata", d.updated_at AS "updatedAt"
               FROM documents d
               LEFT JOIN vehicles v ON v.id = d.vehicle_id
               JOIN service_modules m ON m.id = d.service_module_id
               WHERE d.org_id = $1 AND d.is_current = TRUE AND (v.unit_number = $2 OR d.vehicle_id IS NULL)
               ORDER BY m.sort_order ASC, d.expiration_date ASC NULLS LAST`,
              [ctx.orgId, unitNumber],
            )
          : client.query(
              `SELECT d.id, d.org_id AS "orgId", d.vehicle_id AS "vehicleId",
                      NULL::text AS "unitNumber", d.service_module_id AS "serviceModuleId",
                      m.name AS "serviceModuleName", m.color_hex AS "serviceModuleColor",
                      m.icon_key AS "serviceModuleIconKey", d.title,
                      d.document_number AS "documentNumber", d.issuing_authority AS "issuingAuthority",
                      d.issued_date AS "issuedDate", d.expiration_date AS "expirationDate",
                      d.paper_required AS "paperRequired", d.paper_requirement_reason AS "paperRequirementReason",
                      d.document_signature AS "documentSignature",
                      d.s3_bucket AS "s3Bucket", d.s3_key AS "s3Key",
                      d.original_filename AS "originalFilename", d.mime_type AS "mimeType",
                      d.file_size_bytes::bigint AS "fileSizeBytes",
                      d.sha256_checksum AS "sha256Checksum", d.version,
                      d.custom_metadata AS "customMetadata", d.updated_at AS "updatedAt"
               FROM documents d
               JOIN service_modules m ON m.id = d.service_module_id
               WHERE d.org_id = $1 AND d.is_current = TRUE AND d.vehicle_id IS NULL
               ORDER BY m.sort_order ASC`,
              [ctx.orgId],
            ),
      ]);
      return { modules: modulesRes.rows, vehicles: vehiclesRes.rows, rawDocs: docsRes.rows };
    });

    modules = bundleData.modules;
    vehicles = bundleData.vehicles;
    docs = await Promise.all(
      bundleData.rawDocs.map(async (row) => {
        const url = await createPresignedDownloadUrl(row.s3Bucket, row.s3Key, 300, row.originalFilename).catch(() => undefined);
        return mapDocRow(row, url);
      }),
    );
  }

  res.json({
    serverTime: new Date().toISOString(),
    organization: {
      ...org,
      entitlements: ctx.entitlements,
      enablePermitVault: hasPermitVault,
      enableDropBridge: hasDropBridge,
    },
    modules,
    vehicles,
    documents: docs,
  });
});

app.listen(PORT, () => {
  console.log(`[document-service] Permit Vault Document Engine listening on :${PORT}`);
});
