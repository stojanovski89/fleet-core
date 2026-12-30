import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { z } from 'zod';
import { checkDbHealth, withTenantTx } from '@fleet-core/db';
import { ICONS_BUCKET, buildTenantS3Key, uploadBufferToS3, createPresignedDownloadUrl } from '@fleet-core/s3';
import {
  BUILTIN_ICON_KEYS,
  requireTenantContext,
  validateUploadMagicBytes,
  sanitizeSvgBuffer,
  type TenantRequestContext,
} from '@fleet-core/shared';

const app = express();
app.disable('x-powered-by');
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

const iconUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
});

const PORT = Number(process.env.CONFIG_SERVICE_PORT || 8084);

app.get('/health', async (_req, res) => {
  const dbOk = await checkDbHealth();
  res.status(dbOk ? 200 : 503).json({ service: 'config-service', app: 'Permit Vault', db: dbOk ? 'connected' : 'error' });
});

const permitVaultGuard = requireTenantContext({ requiredApp: 'permit_vault' });
const permitVaultWriteGuard = requireTenantContext({
  requiredApp: 'permit_vault',
  allowedRoles: ['tenant_admin', 'fleet_manager', 'compliance_officer'],
});

app.get('/api/config/icons', permitVaultGuard, (_req, res) => {
  res.json({ builtinIcons: BUILTIN_ICON_KEYS });
});

// Upload custom icon into tenant-isolated private prefix (XSS-safe SVG sanitization + PNG/WebP magic bytes)
app.post('/api/config/icons/upload', permitVaultWriteGuard, iconUpload.single('icon'), async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'Icon file is required' });
    return;
  }

  let uploadBuffer = file.buffer;
  let mimeType = file.mimetype;

  if (file.mimetype === 'image/svg+xml' || file.originalname.toLowerCase().endsWith('.svg')) {
    const svgCheck = sanitizeSvgBuffer(file.buffer);
    if (!svgCheck.safe || !svgCheck.cleaned) {
      res.status(400).json({ error: svgCheck.error || 'Unsafe SVG rejected' });
      return;
    }
    uploadBuffer = svgCheck.cleaned;
    mimeType = 'image/svg+xml';
  } else {
    const magic = validateUploadMagicBytes(file.buffer, ['png', 'webp']);
    if (!magic.valid || !magic.detectedMime) {
      res.status(400).json({ error: 'Only safe SVG, PNG, or WebP icons are allowed' });
      return;
    }
    mimeType = magic.detectedMime;
  }

  const key = buildTenantS3Key(ctx.orgSlug, 'icons', 'modules', file.originalname);
  await uploadBufferToS3(ICONS_BUCKET, key, uploadBuffer, mimeType);
  const url = await createPresignedDownloadUrl(ICONS_BUCKET, key, 3600);
  res.status(201).json({ s3Key: key, url });
});

app.get('/api/modules', permitVaultGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const items = await withTenantTx(ctx.orgId, async (client) => {
    const result = await client.query(
      `SELECT
         m.id, m.org_id AS "orgId", m.slug, m.name, m.description, m.category,
         m.icon_key AS "iconKey", m.custom_icon_s3_key AS "customIconS3Key",
         m.custom_icon_url AS "customIconUrl", m.color_hex AS "colorHex",
         m.sort_order AS "sortOrder", m.is_required AS "isRequired",
         m.has_expiration AS "hasExpiration", m.reminder_lead_days AS "reminderLeadDays",
         m.enabled_in_mobile AS "enabledInMobile", m.scope,
         m.metadata_schema AS "metadataSchema", m.updated_at AS "updatedAt",
         COUNT(d.id)::int AS "documentCount"
       FROM service_modules m
       LEFT JOIN documents d ON d.service_module_id = m.id AND d.is_current = TRUE
       WHERE m.org_id = $1
       GROUP BY m.id
       ORDER BY m.sort_order ASC, m.name ASC`,
      [ctx.orgId],
    );
    return result.rows;
  });
  res.json({ items });
});

const ModuleSchema = z.object({
  name: z.string().min(2).max(80),
  slug: z.string().min(2).max(80).optional(),
  description: z.string().max(300).optional().nullable(),
  category: z.enum(['permits', 'insurance', 'registration', 'safety', 'eld_dot', 'custom']).default('custom'),
  iconKey: z.string().min(1).default('file-text'),
  customIconS3Key: z.string().optional().nullable(),
  customIconUrl: z.string().optional().nullable(),
  colorHex: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#2563EB'),
  sortOrder: z.number().int().default(10),
  isRequired: z.boolean().default(false),
  hasExpiration: z.boolean().default(true),
  reminderLeadDays: z.array(z.number().int()).default([60, 30, 14, 7, 1, 0]),
  enabledInMobile: z.boolean().default(true),
  scope: z.enum(['vehicle', 'fleet', 'both']).default('vehicle'),
  metadataSchema: z.array(z.any()).default([]),
});

app.post('/api/modules', permitVaultWriteGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const parsed = ModuleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid module payload', details: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  const slug =
    d.slug ||
    d.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

  const mod = await withTenantTx(ctx.orgId, async (client) => {
    const result = await client.query(
      `INSERT INTO service_modules (
         org_id, slug, name, description, category, icon_key, custom_icon_s3_key,
         custom_icon_url, color_hex, sort_order, is_required, has_expiration,
         reminder_lead_days, enabled_in_mobile, scope, metadata_schema
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       RETURNING id, slug, name, icon_key AS "iconKey", custom_icon_url AS "customIconUrl", color_hex AS "colorHex"`,
      [
        ctx.orgId, slug, d.name, d.description ?? null, d.category, d.iconKey,
        d.customIconS3Key ?? null, d.customIconUrl ?? null, d.colorHex,
        d.sortOrder, d.isRequired, d.hasExpiration, d.reminderLeadDays,
        d.enabledInMobile, d.scope, JSON.stringify(d.metadataSchema),
      ],
    );
    return result.rows[0];
  });
  res.status(201).json({ module: mod });
});

app.put('/api/modules/:id', permitVaultWriteGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const parsed = ModuleSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid update', details: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  const updated = await withTenantTx(ctx.orgId, async (client) => {
    const result = await client.query(
      `UPDATE service_modules SET
         name = COALESCE($2, name),
         description = COALESCE($3, description),
         category = COALESCE($4, category),
         icon_key = COALESCE($5, icon_key),
         custom_icon_s3_key = COALESCE($6, custom_icon_s3_key),
         custom_icon_url = COALESCE($7, custom_icon_url),
         color_hex = COALESCE($8, color_hex),
         sort_order = COALESCE($9, sort_order),
         is_required = COALESCE($10, is_required),
         has_expiration = COALESCE($11, has_expiration),
         reminder_lead_days = COALESCE($12, reminder_lead_days),
         enabled_in_mobile = COALESCE($13, enabled_in_mobile),
         scope = COALESCE($14, scope),
         updated_at = NOW()
       WHERE id = $1 AND org_id = $15
       RETURNING id, slug, name, color_hex AS "colorHex", icon_key AS "iconKey"`,
      [
        req.params.id, d.name, d.description, d.category, d.iconKey,
        d.customIconS3Key, d.customIconUrl, d.colorHex, d.sortOrder,
        d.isRequired, d.hasExpiration, d.reminderLeadDays, d.enabledInMobile, d.scope,
        ctx.orgId,
      ],
    );
    return result.rows[0] || null;
  });
  if (!updated) {
    res.status(404).json({ error: 'Module not found' });
    return;
  }
  res.json({ module: updated });
});

app.delete('/api/modules/:id', permitVaultWriteGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  await withTenantTx(ctx.orgId, async (client) => {
    await client.query(`DELETE FROM service_modules WHERE id = $1 AND org_id = $2`, [req.params.id, ctx.orgId]);
  });
  res.json({ deleted: true });
});

app.listen(PORT, () => {
  console.log(`[config-service] Permit Vault Module Config listening on :${PORT}`);
});
