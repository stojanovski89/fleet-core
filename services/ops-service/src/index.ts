import express from 'express';
import cors from 'cors';
import { z } from 'zod';
import { query, checkDbHealth } from '@fleet-core/db';

const app = express();
app.use(cors());
app.use(express.json());

const PORT = Number(process.env.OPS_SERVICE_PORT || 8087);

app.get('/health', async (_req, res) => {
  const dbOk = await checkDbHealth();
  res.status(dbOk ? 200 : 503).json({ service: 'ops-service', db: dbOk ? 'connected' : 'error' });
});

function mapTenant(r: any) {
  return {
    ...r,
    s3QuotaGb: Number(r.s3QuotaGb || 50),
    s3UsedBytes: Number(r.s3UsedBytes || 0),
    geofenceRadiusMiles: Number(r.geofenceRadiusMiles ?? 0.5),
    geofenceDwellMinutes: Number(r.geofenceDwellMinutes ?? 5),
    geofenceCheckoutDebounceMinutes: Number(r.geofenceCheckoutDebounceMinutes ?? 3),
    memoryLimitMb: Number(r.memoryLimitMb ?? 1024),
    cpuLimitMillicores: Number(r.cpuLimitMillicores ?? 1000),
  };
}

// List all multi-tenant fleets / clients with live counts & S3 quota usage
app.get('/api/ops/tenants', async (_req, res) => {
  const result = await query(
    `SELECT
       o.id, o.name, o.slug, o.primary_color AS "primaryColor", o.accent_color AS "accentColor",
       COALESCE(o.s3_prefix, 'tenants/' || o.slug || '/') AS "s3Prefix",
       o.s3_quota_gb AS "s3QuotaGb", o.s3_used_bytes AS "s3UsedBytes",
       o.service_tier AS "serviceTier", o.memory_limit_mb AS "memoryLimitMb",
       o.cpu_limit_millicores AS "cpuLimitMillicores",
       o.enable_permit_book AS "enablePermitBook", o.enable_trips_bol AS "enableTripsBol",
       o.geofence_radius_miles AS "geofenceRadiusMiles",
       o.geofence_dwell_minutes AS "geofenceDwellMinutes",
       o.geofence_checkout_debounce_minutes AS "geofenceCheckoutDebounceMinutes",
       o.geofence_battery_mode AS "geofenceBatteryMode",
       (SELECT COUNT(*)::int FROM vehicles v WHERE v.org_id = o.id) AS "vehicleCount",
       (SELECT COUNT(*)::int FROM documents d WHERE d.org_id = o.id AND d.is_current = TRUE) AS "documentCount",
       (SELECT COUNT(*)::int FROM trips t WHERE t.org_id = o.id) AS "tripCount"
     FROM organizations o
     ORDER BY o.created_at ASC`,
  );
  res.json({ items: result.rows.map(mapTenant) });
});

// Create a brand-new independent client/fleet tenant with isolated S3 prefix & default modules
app.post('/api/ops/tenants', async (req, res) => {
  const Schema = z.object({
    name: z.string().min(2),
    slug: z.string().min(2).regex(/^[a-z0-9-]+$/).optional(),
    s3QuotaGb: z.number().min(5).max(10000).default(50),
    serviceTier: z.enum(['shared', 'dedicated']).default('shared'),
    memoryLimitMb: z.number().int().min(512).default(1024),
    cpuLimitMillicores: z.number().int().min(250).default(1000),
    enablePermitBook: z.boolean().default(true),
    enableTripsBol: z.boolean().default(true),
    accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#2563EB'),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid tenant payload', details: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  const slug =
    d.slug ||
    d.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  const s3Prefix = `tenants/${slug}/`;

  const created = await query(
    `INSERT INTO organizations (
       name, slug, accent_color, s3_prefix, s3_quota_gb, service_tier,
       memory_limit_mb, cpu_limit_millicores, enable_permit_book, enable_trips_bol
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING id, name, slug, s3_prefix AS "s3Prefix", s3_quota_gb AS "s3QuotaGb", service_tier AS "serviceTier"`,
    [
      d.name, slug, d.accentColor, s3Prefix, d.s3QuotaGb, d.serviceTier,
      d.memoryLimitMb, d.cpuLimitMillicores, d.enablePermitBook, d.enableTripsBol,
    ],
  );

  // Log ops audit event
  await query(
    `INSERT INTO ops_events (org_id, source, action, target, new_value, triggered_by)
     VALUES ($1, 'admin_portal', 'tenant_created', $2, $3::jsonb, 'ops-admin')`,
    [created.rows[0].id, slug, JSON.stringify({ s3Prefix, s3QuotaGb: d.s3QuotaGb, serviceTier: d.serviceTier })],
  );

  res.status(201).json({ tenant: created.rows[0] });
});

// Upgrade tenant S3 storage quota (called by Jenkins `fleet-core-s3-upgrade` or Admin Portal)
app.put('/api/ops/tenants/:slug/s3-quota', async (req, res) => {
  const Schema = z.object({
    s3QuotaGb: z.number().min(5).max(100000),
    storageClass: z.string().optional(),
    versioning: z.boolean().optional(),
    triggeredBy: z.string().optional(),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid quota payload' });
    return;
  }
  const existing = await query(`SELECT id, s3_quota_gb FROM organizations WHERE slug = $1 OR id::text = $1`, [req.params.slug]);
  if (!existing.rowCount) {
    res.status(404).json({ error: 'Tenant not found' });
    return;
  }
  const org = existing.rows[0];
  await query(`UPDATE organizations SET s3_quota_gb = $2, updated_at = NOW() WHERE id = $1`, [org.id, parsed.data.s3QuotaGb]);
  await query(
    `INSERT INTO ops_events (org_id, source, action, target, previous_value, new_value, triggered_by)
     VALUES ($1, $2, 's3_quota_upgrade', $3, $4::jsonb, $5::jsonb, $6)`,
    [
      org.id,
      parsed.data.triggeredBy === 'jenkins' ? 'jenkins' : 'admin_portal',
      req.params.slug,
      JSON.stringify({ s3QuotaGb: Number(org.s3_quota_gb) }),
      JSON.stringify(parsed.data),
      parsed.data.triggeredBy || 'admin_portal',
    ],
  );
  res.json({ ok: true, s3QuotaGb: parsed.data.s3QuotaGb });
});

// Recalculate live S3 byte usage from documents + bol_documents tables
app.post('/api/ops/tenants/:slug/s3-recalc', async (req, res) => {
  const existing = await query(`SELECT id FROM organizations WHERE slug = $1 OR id::text = $1`, [req.params.slug]);
  if (!existing.rowCount) {
    res.status(404).json({ error: 'Tenant not found' });
    return;
  }
  const orgId = existing.rows[0].id;
  const usage = await query<{ total_bytes: string }>(
    `SELECT (
       COALESCE((SELECT SUM(file_size_bytes) FROM documents WHERE org_id = $1), 0) +
       COALESCE((SELECT SUM(file_size_bytes) FROM bol_documents WHERE org_id = $1), 0)
     )::bigint AS total_bytes`,
    [orgId],
  );
  const used = Number(usage.rows[0].total_bytes);
  await query(`UPDATE organizations SET s3_used_bytes = $2, updated_at = NOW() WHERE id = $1`, [orgId, used]);
  res.json({ ok: true, s3UsedBytes: used });
});

// Scale tenant compute resources (memory, CPU, replicas, RDS sizing — called by Jenkins or Admin Portal)
app.put('/api/ops/tenants/:slug/resources', async (req, res) => {
  const Schema = z.object({
    memoryLimitMb: z.number().int().min(512).max(65536),
    cpuLimitMillicores: z.number().int().min(250).max(16000),
    serviceTier: z.enum(['shared', 'dedicated']).optional(),
    serviceName: z.string().optional(),
    replicas: z.number().int().min(1).max(50).optional(),
    rdsInstanceClass: z.string().optional(),
    rdsStorageGb: z.number().int().optional(),
    triggeredBy: z.string().optional(),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid resource scaling payload' });
    return;
  }
  const existing = await query(
    `SELECT id, memory_limit_mb, cpu_limit_millicores, service_tier FROM organizations WHERE slug = $1 OR id::text = $1`,
    [req.params.slug],
  );
  if (!existing.rowCount) {
    res.status(404).json({ error: 'Tenant not found' });
    return;
  }
  const org = existing.rows[0];
  await query(
    `UPDATE organizations SET
       memory_limit_mb = $2,
       cpu_limit_millicores = $3,
       service_tier = COALESCE($4, service_tier),
       updated_at = NOW()
     WHERE id = $1`,
    [org.id, parsed.data.memoryLimitMb, parsed.data.cpuLimitMillicores, parsed.data.serviceTier ?? null],
  );
  await query(
    `INSERT INTO ops_events (org_id, source, action, target, previous_value, new_value, triggered_by)
     VALUES ($1, $2, 'scale_memory', $3, $4::jsonb, $5::jsonb, $6)`,
    [
      org.id,
      parsed.data.triggeredBy === 'jenkins' ? 'jenkins' : 'admin_portal',
      parsed.data.serviceName || req.params.slug,
      JSON.stringify({ memoryLimitMb: org.memory_limit_mb, cpuLimitMillicores: org.cpu_limit_millicores, serviceTier: org.service_tier }),
      JSON.stringify(parsed.data),
      parsed.data.triggeredBy || 'admin_portal',
    ],
  );
  res.json({ ok: true, applied: parsed.data });
});

// Reconfigure geofence auto check-in / check-out thresholds (called by Jenkins `fleet-core-geofence-config` or Admin Portal)
app.put('/api/ops/tenants/:slug/geofence', async (req, res) => {
  const Schema = z.object({
    geofenceRadiusMiles: z.number().min(0.05).max(10),
    geofenceDwellMinutes: z.number().int().min(1).max(120),
    geofenceCheckoutDebounceMinutes: z.number().int().min(1).max(60),
    geofenceBatteryMode: z.enum(['balanced', 'low_power', 'high_accuracy']).default('balanced'),
    triggeredBy: z.string().optional(),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid geofence config' });
    return;
  }
  const d = parsed.data;
  if (req.params.slug === 'all') {
    await query(
      `UPDATE organizations SET
         geofence_radius_miles = $1, geofence_dwell_minutes = $2,
         geofence_checkout_debounce_minutes = $3, geofence_battery_mode = $4, updated_at = NOW()`,
      [d.geofenceRadiusMiles, d.geofenceDwellMinutes, d.geofenceCheckoutDebounceMinutes, d.geofenceBatteryMode],
    );
    await query(
      `INSERT INTO ops_events (source, action, target, new_value, triggered_by)
       VALUES ($1, 'geofence_config_update', 'all', $2::jsonb, $3)`,
      [d.triggeredBy === 'jenkins' ? 'jenkins' : 'admin_portal', JSON.stringify(d), d.triggeredBy || 'admin_portal'],
    );
    res.json({ ok: true, scope: 'all', geofence: d });
    return;
  }

  const existing = await query(
    `SELECT id, geofence_radius_miles, geofence_dwell_minutes FROM organizations WHERE slug = $1 OR id::text = $1`,
    [req.params.slug],
  );
  if (!existing.rowCount) {
    res.status(404).json({ error: 'Tenant not found' });
    return;
  }
  const org = existing.rows[0];
  await query(
    `UPDATE organizations SET
       geofence_radius_miles = $2, geofence_dwell_minutes = $3,
       geofence_checkout_debounce_minutes = $4, geofence_battery_mode = $5, updated_at = NOW()
     WHERE id = $1`,
    [org.id, d.geofenceRadiusMiles, d.geofenceDwellMinutes, d.geofenceCheckoutDebounceMinutes, d.geofenceBatteryMode],
  );
  await query(
    `INSERT INTO ops_events (org_id, source, action, target, previous_value, new_value, triggered_by)
     VALUES ($1, $2, 'geofence_config_update', $3, $4::jsonb, $5::jsonb, $6)`,
    [
      org.id,
      d.triggeredBy === 'jenkins' ? 'jenkins' : 'admin_portal',
      req.params.slug,
      JSON.stringify({ radiusMiles: Number(org.geofence_radius_miles), dwellMinutes: org.geofence_dwell_minutes }),
      JSON.stringify(d),
      d.triggeredBy || 'admin_portal',
    ],
  );
  res.json({ ok: true, geofence: d });
});

app.get('/api/ops/events', async (_req, res) => {
  const result = await query(
    `SELECT e.id, o.slug AS "tenantSlug", e.source, e.action, e.target,
            e.previous_value AS "previousValue", e.new_value AS "newValue",
            e.triggered_by AS "triggeredBy", e.status, e.created_at AS "createdAt"
     FROM ops_events e
     LEFT JOIN organizations o ON o.id = e.org_id
     ORDER BY e.created_at DESC LIMIT 100`,
  );
  res.json({ items: result.rows });
});

app.post('/api/ops/events', async (req, res) => {
  const { source = 'jenkins', action = 'manual_event', target = 'all', newValue = {}, triggeredBy = 'jenkins' } = req.body || {};
  await query(
    `INSERT INTO ops_events (source, action, target, new_value, triggered_by)
     VALUES ($1, $2, $3, $4::jsonb, $5)`,
    [source, action, target, JSON.stringify(newValue), triggeredBy],
  );
  res.status(201).json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`[ops-service] listening on :${PORT}`);
});
