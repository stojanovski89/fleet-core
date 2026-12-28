import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { z } from 'zod';
import { query, checkDbHealth } from '@fleet-core/db';
import { ICONS_BUCKET, uploadBufferToS3, getPublicIconUrl } from '@fleet-core/s3';
import { BUILTIN_ICON_KEYS } from '@fleet-core/shared';

const app = express();
app.use(cors());
app.use(express.json());

const iconUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 }, // 2 MB max icon
});

const PORT = Number(process.env.CONFIG_SERVICE_PORT || 8084);

app.get('/health', async (_req, res) => {
  const dbOk = await checkDbHealth();
  res.status(dbOk ? 200 : 503).json({ service: 'config-service', db: dbOk ? 'connected' : 'error' });
});

async function getDefaultOrgId(): Promise<string> {
  const res = await query<{ id: string }>(`SELECT id FROM organizations LIMIT 1`);
  if (!res.rowCount) throw new Error('Organization not seeded');
  return res.rows[0].id;
}

app.get('/api/config/icons', (_req, res) => {
  res.json({ builtinIcons: BUILTIN_ICON_KEYS });
});

// Upload custom SVG / PNG / WebP icon into S3 icons bucket
app.post('/api/config/icons/upload', iconUpload.single('icon'), async (req, res) => {
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'Icon file is required' });
    return;
  }
  const allowed = ['image/svg+xml', 'image/png', 'image/webp'];
  if (!allowed.includes(file.mimetype)) {
    res.status(400).json({ error: 'Only SVG, PNG, or WebP icons are allowed' });
    return;
  }
  const orgId = await getDefaultOrgId();
  const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
  const key = `${orgId}/icons/${Date.now()}-${safeName}`;
  await uploadBufferToS3(ICONS_BUCKET, key, file.buffer, file.mimetype);
  const url = getPublicIconUrl(ICONS_BUCKET, key);
  res.status(201).json({ s3Key: key, url });
});

// List dynamic service modules (rendered live in Admin Portal AND Android app)
app.get('/api/modules', async (_req, res) => {
  const orgId = await getDefaultOrgId();
  const result = await query(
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
    [orgId],
  );
  res.json({ items: result.rows });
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

app.post('/api/modules', async (req, res) => {
  const parsed = ModuleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid module payload', details: parsed.error.flatten() });
    return;
  }
  const orgId = await getDefaultOrgId();
  const d = parsed.data;
  const slug =
    d.slug ||
    d.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

  const result = await query(
    `INSERT INTO service_modules (
       org_id, slug, name, description, category, icon_key, custom_icon_s3_key,
       custom_icon_url, color_hex, sort_order, is_required, has_expiration,
       reminder_lead_days, enabled_in_mobile, scope, metadata_schema
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
     RETURNING id, slug, name, icon_key AS "iconKey", custom_icon_url AS "customIconUrl", color_hex AS "colorHex"`,
    [
      orgId, slug, d.name, d.description ?? null, d.category, d.iconKey,
      d.customIconS3Key ?? null, d.customIconUrl ?? null, d.colorHex,
      d.sortOrder, d.isRequired, d.hasExpiration, d.reminderLeadDays,
      d.enabledInMobile, d.scope, JSON.stringify(d.metadataSchema),
    ],
  );
  res.status(201).json({ module: result.rows[0] });
});

app.put('/api/modules/:id', async (req, res) => {
  const parsed = ModuleSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid update', details: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  const result = await query(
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
     WHERE id = $1
     RETURNING id, slug, name, color_hex AS "colorHex", icon_key AS "iconKey"`,
    [
      req.params.id, d.name, d.description, d.category, d.iconKey,
      d.customIconS3Key, d.customIconUrl, d.colorHex, d.sortOrder,
      d.isRequired, d.hasExpiration, d.reminderLeadDays, d.enabledInMobile, d.scope,
    ],
  );
  if (!result.rowCount) {
    res.status(404).json({ error: 'Module not found' });
    return;
  }
  res.json({ module: result.rows[0] });
});

app.delete('/api/modules/:id', async (req, res) => {
  await query(`DELETE FROM service_modules WHERE id = $1`, [req.params.id]);
  res.json({ deleted: true });
});

app.listen(PORT, () => {
  console.log(`[config-service] listening on :${PORT}`);
});
