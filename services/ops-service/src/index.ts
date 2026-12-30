import express from 'express';
import cors from 'cors';
import { z } from 'zod';
import { checkDbHealth, withPlatformTx, withTenantTx } from '@fleet-core/db';
import {
  extractBearerToken,
  parseCookies,
  verifyPlatformTokenAsync,
  verifyJenkinsRequest,
  hashPassword,
  JENKINS_SIGNATURE_HEADER,
  JENKINS_TIMESTAMP_HEADER,
  PLATFORM_COOKIE_NAME,
  type AppModuleKey,
} from '@fleet-core/shared';

const app = express();
app.disable('x-powered-by');
app.use(cors({ origin: true, credentials: true }));

// Capture raw body for exact HMAC-SHA256 verification of Jenkins calls
app.use(
  express.json({
    limit: '2mb',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf.toString('utf8');
    },
  }),
);

const PORT = Number(process.env.OPS_SERVICE_PORT || 8087);
const GATEWAY_URL = process.env.GATEWAY_URL || 'http://gateway:8080';

app.get('/health', async (_req, res) => {
  const dbOk = await checkDbHealth();
  res.status(dbOk ? 200 : 503).json({
    service: 'ops-service',
    role: 'stoneBridgeOne Control Plane',
    db: dbOk ? 'connected' : 'error',
  });
});

// ---------------------------------------------------------------------------
// Zero-Trust Control Plane Auth: Platform Admin RS256 JWT OR Jenkins HMAC-SHA256
// ---------------------------------------------------------------------------
async function requireControlAuth(req: any, res: express.Response, next: express.NextFunction) {
  // Option A: Jenkins signed HMAC-SHA256 request
  const ts = req.headers[JENKINS_TIMESTAMP_HEADER];
  const sig = req.headers[JENKINS_SIGNATURE_HEADER];
  if (ts && sig) {
    const ok = verifyJenkinsRequest(req.method, req.originalUrl, req.rawBody || '', ts, sig);
    if (!ok) {
      res.status(401).json({ error: 'Invalid or expired Jenkins HMAC-SHA256 signature', code: 'INVALID_JENKINS_HMAC' });
      return;
    }
    req.controlActor = { source: 'jenkins', email: 'jenkins-automation@stonebridgeone.internal', role: 'sre_operator' };
    return next();
  }

  // Option B: stoneBridgeOne Control Platform Admin JWT (cookie or Bearer)
  const cookies = parseCookies(req.headers.cookie);
  const token = extractBearerToken(req.headers.authorization) || cookies[PLATFORM_COOKIE_NAME];
  if (!token) {
    res.status(401).json({ error: 'stoneBridgeOne Control authentication required' });
    return;
  }
  try {
    const payload = await verifyPlatformTokenAsync(token);
    req.controlActor = { source: 'control_plane', email: payload.email, role: payload.role };
    next();
  } catch {
    res.status(403).json({ error: 'Invalid Platform Admin credentials' });
  }
}

app.use('/api/ops', requireControlAuth);

async function notifyGatewayCacheFlush() {
  try {
    await fetch(`${GATEWAY_URL}/internal/cache-flush`, { method: 'POST' });
  } catch {
    // non-fatal if gateway is unreachable during bootstrap
  }
}

// Default Permit Vault modules auto-bootstrapped when a client activates Permit Vault!
const BOOTSTRAP_PERMIT_MODULES = [
  { slug: 'auto-liability-insurance', name: 'Auto Liability Insurance', category: 'insurance', iconKey: 'shield-check', colorHex: '#2563EB', sortOrder: 1, isRequired: true, scope: 'both' },
  { slug: 'irp-cab-card', name: 'IRP Cab Card / Registration', category: 'registration', iconKey: 'id-card', colorHex: '#059669', sortOrder: 2, isRequired: true, scope: 'vehicle' },
  { slug: 'ifta-license', name: 'IFTA License & Decals', category: 'permits', iconKey: 'fuel', colorHex: '#D97706', sortOrder: 3, isRequired: true, scope: 'fleet' },
  { slug: 'dot-annual-inspection', name: 'DOT Annual Inspection', category: 'safety', iconKey: 'clipboard-check', colorHex: '#DC2626', sortOrder: 4, isRequired: true, scope: 'vehicle' },
  { slug: 'state-oversize-permits', name: 'State & Oversize Permits', category: 'permits', iconKey: 'map-pin', colorHex: '#0891B2', sortOrder: 5, isRequired: false, scope: 'vehicle' },
  { slug: 'hazmat-registration', name: 'HazMat Safety Permit', category: 'safety', iconKey: 'flame', colorHex: '#EA580C', sortOrder: 6, isRequired: false, scope: 'fleet' },
];

async function bootstrapPermitVaultModules(orgId: string) {
  await withTenantTx(orgId, async (client) => {
    for (const m of BOOTSTRAP_PERMIT_MODULES) {
      await client.query(
        `INSERT INTO service_modules (
           org_id, slug, name, category, icon_key, color_hex, sort_order, is_required, scope
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (org_id, slug) DO NOTHING`,
        [orgId, m.slug, m.name, m.category, m.iconKey, m.colorHex, m.sortOrder, m.isRequired, m.scope],
      );
    }
  });
}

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

// ---------------------------------------------------------------------------
// 1. Live Multi-Stack Monitoring (Core Services + Per-Client Isolated Containers)
// ---------------------------------------------------------------------------
app.get('/api/ops/monitor/stacks', async (_req, res) => {
  let gatewayHealth: any = { status: 'unreachable', services: {} };
  try {
    const resp = await fetch(`${GATEWAY_URL}/health`);
    gatewayHealth = await resp.json();
  } catch {
    // keep unreachable status
  }

  const stacks = await withPlatformTx(async (client) => {
    const orgs = await client.query(
      `SELECT o.id, o.name, o.slug, o.status, o.portal_domain AS "portalDomain",
              o.container_project AS "containerProject", o.container_network AS "containerNetwork",
              o.service_tier AS "serviceTier", o.memory_limit_mb AS "memoryLimitMb",
              o.cpu_limit_millicores AS "cpuLimitMillicores", o.s3_quota_gb AS "s3QuotaGb",
              o.s3_used_bytes AS "s3UsedBytes"
       FROM organizations o ORDER BY o.created_at ASC`,
    );

    const results = [];
    for (const org of orgs.rows) {
      const ents = await client.query(
        `SELECT app_key AS "appKey", status, deployment_mode AS "deploymentMode",
                container_stack_name AS "containerStackName",
                service_endpoints_json AS "serviceEndpoints", activated_by AS "activatedBy",
                updated_at AS "updatedAt"
         FROM tenant_entitlements WHERE org_id = $1 ORDER BY app_key ASC`,
        [org.id],
      );

      // Probe any dedicated per-client container endpoints live
      const containerProbes: Record<string, { url: string; status: string }> = {};
      for (const e of ents.rows) {
        const eps = e.serviceEndpoints || {};
        for (const [svcName, svcUrl] of Object.entries(eps)) {
          try {
            const controller = new AbortController();
            const t = setTimeout(() => controller.abort(), 1500);
            const r = await fetch(`${svcUrl}/health`, { signal: controller.signal });
            clearTimeout(t);
            containerProbes[svcName] = { url: String(svcUrl), status: r.ok ? 'healthy' : 'degraded' };
          } catch {
            containerProbes[svcName] = { url: String(svcUrl), status: 'offline' };
          }
        }
      }

      results.push({
        ...org,
        s3QuotaGb: Number(org.s3QuotaGb || 50),
        s3UsedBytes: Number(org.s3UsedBytes || 0),
        entitlements: ents.rows,
        containerProbes,
      });
    }
    return results;
  });

  res.json({
    timestamp: new Date().toISOString(),
    corePlatform: gatewayHealth,
    clientStacks: stacks,
  });
});

// ---------------------------------------------------------------------------
// 2. List & Provision Multi-Tenant Client Spaces (with Custom Domain + Initial Admin)
// ---------------------------------------------------------------------------
app.get('/api/ops/tenants', async (_req, res) => {
  const items = await withPlatformTx(async (client) => {
    const result = await client.query(
      `SELECT
         o.id, o.name, o.slug, o.status, o.portal_domain AS "portalDomain",
         o.container_project AS "containerProject", o.container_network AS "containerNetwork",
         o.entitlement_version AS "entitlementVersion",
         o.primary_color AS "primaryColor", o.accent_color AS "accentColor",
         COALESCE(o.s3_prefix, 'tenants/' || o.slug || '/') AS "s3Prefix",
         o.s3_quota_gb AS "s3QuotaGb", o.s3_used_bytes AS "s3UsedBytes",
         o.service_tier AS "serviceTier", o.memory_limit_mb AS "memoryLimitMb",
         o.cpu_limit_millicores AS "cpuLimitMillicores",
         o.geofence_radius_miles AS "geofenceRadiusMiles",
         o.geofence_dwell_minutes AS "geofenceDwellMinutes",
         o.geofence_checkout_debounce_minutes AS "geofenceCheckoutDebounceMinutes",
         o.geofence_battery_mode AS "geofenceBatteryMode",
         EXISTS(SELECT 1 FROM tenant_entitlements te WHERE te.org_id = o.id AND te.app_key = 'permit_vault' AND te.status IN ('active','trial')) AS "enablePermitVault",
         EXISTS(SELECT 1 FROM tenant_entitlements te WHERE te.org_id = o.id AND te.app_key = 'drop_bridge' AND te.status IN ('active','trial')) AS "enableDropBridge",
         (SELECT COUNT(*)::int FROM vehicles v WHERE v.org_id = o.id) AS "vehicleCount",
         (SELECT COUNT(*)::int FROM documents d WHERE d.org_id = o.id AND d.is_current = TRUE) AS "documentCount",
         (SELECT COUNT(*)::int FROM trips t WHERE t.org_id = o.id) AS "tripCount"
       FROM organizations o
       ORDER BY o.created_at ASC`,
    );

    const enriched = [];
    for (const row of result.rows) {
      const [domRes, entRes] = await Promise.all([
        client.query(
          `SELECT id, org_id AS "orgId", domain, is_primary AS "isPrimary",
                  verification_token AS "verificationToken", verified_at AS "verifiedAt",
                  tls_status AS "tlsStatus", sso_enforced AS "ssoEnforced"
           FROM tenant_domains WHERE org_id = $1 ORDER BY is_primary DESC, created_at ASC`,
          [row.id],
        ),
        client.query(
          `SELECT id, org_id AS "orgId", app_key AS "appKey", status, plan_tier AS "planTier",
                  deployment_mode AS "deploymentMode", container_stack_name AS "containerStackName",
                  service_endpoints_json AS "serviceEndpoints", limits_json AS "limits",
                  activated_by AS "activatedBy", activated_at AS "activatedAt", updated_at AS "updatedAt"
           FROM tenant_entitlements WHERE org_id = $1 ORDER BY app_key ASC`,
          [row.id],
        ),
      ]);
      enriched.push({ ...mapTenant(row), domains: domRes.rows, entitlements: entRes.rows });
    }
    return enriched;
  });

  res.json({ items });
});

app.post('/api/ops/tenants', async (req: any, res) => {
  const Schema = z.object({
    name: z.string().min(2),
    slug: z.string().min(2).regex(/^[a-z0-9-]+$/).optional(),
    customDomain: z.string().min(4).regex(/^[a-z0-9.-]+$/i).optional(),
    s3QuotaGb: z.number().min(5).max(10000).default(50),
    serviceTier: z.enum(['shared', 'dedicated']).default('dedicated'),
    memoryLimitMb: z.number().int().min(512).default(1024),
    cpuLimitMillicores: z.number().int().min(250).default(1000),
    enablePermitVault: z.boolean().default(false),
    enableDropBridge: z.boolean().default(true),
    accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#0EA5E9'),
    adminEmail: z.string().email().optional(),
    adminPassword: z.string().min(10).optional(),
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
  const domain = (d.customDomain || `${slug}.stonebridgeone.local`).toLowerCase();
  const containerProject = `sb1-${slug}`;
  const containerNetwork = `sb1-net-${slug}`;

  const created = await withPlatformTx(async (client) => {
    const orgRes = await client.query(
      `INSERT INTO organizations (
         name, slug, portal_domain, container_project, container_network, dedicated_db_name,
         accent_color, s3_prefix, s3_quota_gb, service_tier,
         memory_limit_mb, cpu_limit_millicores, enable_permit_book, enable_trips_bol
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING id, name, slug, portal_domain AS "portalDomain", container_project AS "containerProject", s3_prefix AS "s3Prefix"`,
      [
        d.name,
        slug,
        domain,
        containerProject,
        containerNetwork,
        `sb1_${slug.replace(/-/g, '_')}`,
        d.accentColor,
        s3Prefix,
        d.s3QuotaGb,
        d.serviceTier,
        d.memoryLimitMb,
        d.cpuLimitMillicores,
        d.enablePermitVault,
        d.enableDropBridge,
      ],
    );
    const org = orgRes.rows[0];

    await client.query(
      `INSERT INTO tenant_domains (org_id, domain, is_primary, verified_at, tls_status)
       VALUES ($1, $2, TRUE, NOW(), 'active')`,
      [org.id, domain],
    );

    const deploymentMode = d.serviceTier === 'dedicated' ? 'dedicated_container' : 'shared';
    await client.query(
      `INSERT INTO tenant_entitlements (org_id, app_key, status, deployment_mode, container_stack_name, activated_by, activated_at)
       VALUES
         ($1, 'permit_vault', $2, $4, $5, $6, CASE WHEN $2 = 'active' THEN NOW() ELSE NULL END),
         ($1, 'drop_bridge',  $3, $4, $5, $6, CASE WHEN $3 = 'active' THEN NOW() ELSE NULL END)`,
      [
        org.id,
        d.enablePermitVault ? 'active' : 'inactive',
        d.enableDropBridge ? 'active' : 'inactive',
        deploymentMode,
        containerProject,
        req.controlActor.email,
      ],
    );

    if (d.adminEmail && d.adminPassword) {
      await client.query(
        `INSERT INTO users (org_id, email, full_name, role, password_hash, active)
         VALUES ($1, LOWER($2), $3, 'tenant_admin', $4, TRUE)`,
        [org.id, d.adminEmail, `${d.name} Admin`, hashPassword(d.adminPassword)],
      );
    }

    await client.query(
      `INSERT INTO ops_events (org_id, source, action, target, new_value, triggered_by)
       VALUES ($1, $2, 'tenant_provisioned', $3, $4::jsonb, $5)`,
      [
        org.id,
        req.controlActor.source,
        slug,
        JSON.stringify({
          domain,
          containerProject,
          enablePermitVault: d.enablePermitVault,
          enableDropBridge: d.enableDropBridge,
          s3QuotaGb: d.s3QuotaGb,
        }),
        req.controlActor.email,
      ],
    );

    return org;
  });

  if (d.enablePermitVault) {
    await bootstrapPermitVaultModules(created.id);
  }
  await notifyGatewayCacheFlush();

  res.status(201).json({ tenant: created });
});

// ---------------------------------------------------------------------------
// 3. Per-Client App Entitlement Activation (Called by Jenkins `sb1-tenant-provision` or Control Plane!)
// ---------------------------------------------------------------------------
app.put('/api/ops/tenants/:slug/entitlements', async (req: any, res) => {
  const Schema = z.object({
    permitVault: z.enum(['active', 'inactive', 'trial', 'suspended']).optional(),
    dropBridge: z.enum(['active', 'inactive', 'trial', 'suspended']).optional(),
    deploymentMode: z.enum(['dedicated_container', 'shared']).default('dedicated_container'),
    serviceEndpoints: z.record(z.string(), z.string()).optional(),
    jenkinsBuild: z.string().optional(),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid entitlements payload', details: parsed.error.flatten() });
    return;
  }

  const d = parsed.data;
  const actorLabel = d.jenkinsBuild ? `jenkins:${d.jenkinsBuild}` : req.controlActor.email;

  const updated = await withPlatformTx(async (client) => {
    const orgRes = await client.query<{ id: string; slug: string; container_project: string }>(
      `SELECT id, slug, COALESCE(container_project, 'sb1-' || slug) AS container_project
       FROM organizations WHERE slug = $1 OR id::text = $1 LIMIT 1`,
      [req.params.slug],
    );
    if (!orgRes.rowCount) return null;
    const org = orgRes.rows[0];

    const changes: Array<{ appKey: AppModuleKey; status: string }> = [];
    if (d.permitVault) changes.push({ appKey: 'permit_vault', status: d.permitVault });
    if (d.dropBridge) changes.push({ appKey: 'drop_bridge', status: d.dropBridge });

    for (const ch of changes) {
      const endpointsForApp: Record<string, string> = {};
      if (d.serviceEndpoints) {
        if (ch.appKey === 'drop_bridge' && d.serviceEndpoints.trips) {
          endpointsForApp.trips = d.serviceEndpoints.trips;
        }
        if (ch.appKey === 'permit_vault') {
          for (const k of ['fleet', 'documents', 'config', 'reminders']) {
            if (d.serviceEndpoints[k]) endpointsForApp[k] = d.serviceEndpoints[k];
          }
        }
      }

      await client.query(
        `INSERT INTO tenant_entitlements (
           org_id, app_key, status, deployment_mode, container_stack_name,
           service_endpoints_json, activated_by, activated_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, CASE WHEN $3 IN ('active','trial') THEN NOW() ELSE NULL END, NOW())
         ON CONFLICT (org_id, app_key) DO UPDATE SET
           status = EXCLUDED.status,
           deployment_mode = EXCLUDED.deployment_mode,
           service_endpoints_json = CASE
             WHEN jsonb_typeof(EXCLUDED.service_endpoints_json) = 'object' AND EXCLUDED.service_endpoints_json != '{}'::jsonb
             THEN EXCLUDED.service_endpoints_json
             ELSE tenant_entitlements.service_endpoints_json
           END,
           activated_by = EXCLUDED.activated_by,
           activated_at = COALESCE(tenant_entitlements.activated_at, EXCLUDED.activated_at),
           updated_at = NOW()`,
        [org.id, ch.appKey, ch.status, d.deploymentMode, org.container_project, JSON.stringify(endpointsForApp), actorLabel],
      );
    }

    // Keep legacy org flags + entitlement_version in sync
    await client.query(
      `UPDATE organizations SET
         enable_permit_book = COALESCE($2, enable_permit_book),
         enable_trips_bol = COALESCE($3, enable_trips_bol),
         entitlement_version = entitlement_version + 1,
         updated_at = NOW()
       WHERE id = $1`,
      [
        org.id,
        d.permitVault ? d.permitVault === 'active' || d.permitVault === 'trial' : null,
        d.dropBridge ? d.dropBridge === 'active' || d.dropBridge === 'trial' : null,
      ],
    );

    await client.query(
      `INSERT INTO ops_events (org_id, source, action, target, new_value, triggered_by)
       VALUES ($1, $2, 'entitlements_updated', $3, $4::jsonb, $5)`,
      [org.id, req.controlActor.source, org.slug, JSON.stringify(d), actorLabel],
    );

    return org;
  });

  if (!updated) {
    res.status(404).json({ error: 'Tenant not found' });
    return;
  }

  if (d.permitVault === 'active' || d.permitVault === 'trial') {
    await bootstrapPermitVaultModules(updated.id);
  }
  await notifyGatewayCacheFlush();

  res.json({ ok: true, tenant: updated.slug, applied: d });
});

// ---------------------------------------------------------------------------
// 4. Custom Domain Registration & DNS Verification
// ---------------------------------------------------------------------------
app.post('/api/ops/tenants/:slug/domains', async (req: any, res) => {
  const Schema = z.object({
    domain: z.string().min(4).regex(/^[a-z0-9.-]+$/i),
    isPrimary: z.boolean().default(false),
    autoVerify: z.boolean().default(false),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid custom domain is required' });
    return;
  }
  const result = await withPlatformTx(async (client) => {
    const orgRes = await client.query<{ id: string }>(`SELECT id FROM organizations WHERE slug = $1 OR id::text = $1`, [
      req.params.slug,
    ]);
    if (!orgRes.rowCount) return null;
    const orgId = orgRes.rows[0].id;
    const d = parsed.data;
    const domRes = await client.query(
      `INSERT INTO tenant_domains (org_id, domain, is_primary, verified_at, tls_status)
       VALUES ($1, LOWER($2), $3, CASE WHEN $4 THEN NOW() ELSE NULL END, CASE WHEN $4 THEN 'active' ELSE 'pending' END)
       RETURNING id, domain, verification_token AS "verificationToken", verified_at AS "verifiedAt", tls_status AS "tlsStatus"`,
      [orgId, d.domain, d.isPrimary, d.autoVerify],
    );
    if (d.isPrimary) {
      await client.query(`UPDATE organizations SET portal_domain = LOWER($2) WHERE id = $1`, [orgId, d.domain]);
    }
    return domRes.rows[0];
  });
  if (!result) {
    res.status(404).json({ error: 'Tenant not found' });
    return;
  }
  await notifyGatewayCacheFlush();
  res.status(201).json({
    domain: result,
    dnsTxtRecord: `_stonebridgeone-verify.${result.domain} TXT ${result.verificationToken}`,
  });
});

// ---------------------------------------------------------------------------
// 5. S3 Quotas, Compute Scaling, Geofence Config & Ops Audit Log
// ---------------------------------------------------------------------------
app.put('/api/ops/tenants/:slug/s3-quota', async (req: any, res) => {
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
  const ok = await withPlatformTx(async (client) => {
    const existing = await client.query(`SELECT id, s3_quota_gb FROM organizations WHERE slug = $1 OR id::text = $1`, [
      req.params.slug,
    ]);
    if (!existing.rowCount) return false;
    const org = existing.rows[0];
    await client.query(`UPDATE organizations SET s3_quota_gb = $2, updated_at = NOW() WHERE id = $1`, [
      org.id,
      parsed.data.s3QuotaGb,
    ]);
    await client.query(
      `INSERT INTO ops_events (org_id, source, action, target, previous_value, new_value, triggered_by)
       VALUES ($1, $2, 's3_quota_upgrade', $3, $4::jsonb, $5::jsonb, $6)`,
      [
        org.id,
        req.controlActor.source,
        req.params.slug,
        JSON.stringify({ s3QuotaGb: Number(org.s3_quota_gb) }),
        JSON.stringify(parsed.data),
        parsed.data.triggeredBy || req.controlActor.email,
      ],
    );
    return true;
  });
  if (!ok) {
    res.status(404).json({ error: 'Tenant not found' });
    return;
  }
  res.json({ ok: true, s3QuotaGb: parsed.data.s3QuotaGb });
});

app.post('/api/ops/tenants/:slug/s3-recalc', async (req, res) => {
  const used = await withPlatformTx(async (client) => {
    const existing = await client.query(`SELECT id FROM organizations WHERE slug = $1 OR id::text = $1`, [
      req.params.slug,
    ]);
    if (!existing.rowCount) return null;
    const orgId = existing.rows[0].id;
    const usage = await client.query<{ total_bytes: string }>(
      `SELECT (
         COALESCE((SELECT SUM(file_size_bytes) FROM documents WHERE org_id = $1), 0) +
         COALESCE((SELECT SUM(file_size_bytes) FROM bol_documents WHERE org_id = $1), 0)
       )::bigint AS total_bytes`,
      [orgId],
    );
    const total = Number(usage.rows[0].total_bytes);
    await client.query(`UPDATE organizations SET s3_used_bytes = $2, updated_at = NOW() WHERE id = $1`, [orgId, total]);
    return total;
  });
  if (used === null) {
    res.status(404).json({ error: 'Tenant not found' });
    return;
  }
  res.json({ ok: true, s3UsedBytes: used });
});

app.put('/api/ops/tenants/:slug/resources', async (req: any, res) => {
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
  const ok = await withPlatformTx(async (client) => {
    const existing = await client.query(
      `SELECT id, memory_limit_mb, cpu_limit_millicores, service_tier FROM organizations WHERE slug = $1 OR id::text = $1`,
      [req.params.slug],
    );
    if (!existing.rowCount) return false;
    const org = existing.rows[0];
    await client.query(
      `UPDATE organizations SET
         memory_limit_mb = $2, cpu_limit_millicores = $3,
         service_tier = COALESCE($4, service_tier), updated_at = NOW()
       WHERE id = $1`,
      [org.id, parsed.data.memoryLimitMb, parsed.data.cpuLimitMillicores, parsed.data.serviceTier ?? null],
    );
    await client.query(
      `INSERT INTO ops_events (org_id, source, action, target, previous_value, new_value, triggered_by)
       VALUES ($1, $2, 'scale_resources', $3, $4::jsonb, $5::jsonb, $6)`,
      [
        org.id,
        req.controlActor.source,
        parsed.data.serviceName || req.params.slug,
        JSON.stringify({ memoryLimitMb: org.memory_limit_mb, cpuLimitMillicores: org.cpu_limit_millicores }),
        JSON.stringify(parsed.data),
        parsed.data.triggeredBy || req.controlActor.email,
      ],
    );
    return true;
  });
  if (!ok) {
    res.status(404).json({ error: 'Tenant not found' });
    return;
  }
  res.json({ ok: true, applied: parsed.data });
});

app.put('/api/ops/tenants/:slug/geofence', async (req: any, res) => {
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
  await withPlatformTx(async (client) => {
    if (req.params.slug === 'all') {
      await client.query(
        `UPDATE organizations SET
           geofence_radius_miles = $1, geofence_dwell_minutes = $2,
           geofence_checkout_debounce_minutes = $3, geofence_battery_mode = $4, updated_at = NOW()`,
        [d.geofenceRadiusMiles, d.geofenceDwellMinutes, d.geofenceCheckoutDebounceMinutes, d.geofenceBatteryMode],
      );
      await client.query(
        `INSERT INTO ops_events (source, action, target, new_value, triggered_by)
         VALUES ($1, 'geofence_config_update', 'all', $2::jsonb, $3)`,
        [req.controlActor.source, JSON.stringify(d), d.triggeredBy || req.controlActor.email],
      );
      return;
    }
    const existing = await client.query(`SELECT id FROM organizations WHERE slug = $1 OR id::text = $1`, [req.params.slug]);
    if (!existing.rowCount) throw new Error('NOT_FOUND');
    await client.query(
      `UPDATE organizations SET
         geofence_radius_miles = $2, geofence_dwell_minutes = $3,
         geofence_checkout_debounce_minutes = $4, geofence_battery_mode = $5, updated_at = NOW()
       WHERE id = $1`,
      [existing.rows[0].id, d.geofenceRadiusMiles, d.geofenceDwellMinutes, d.geofenceCheckoutDebounceMinutes, d.geofenceBatteryMode],
    );
    await client.query(
      `INSERT INTO ops_events (org_id, source, action, target, new_value, triggered_by)
       VALUES ($1, $2, 'geofence_config_update', $3, $4::jsonb, $5)`,
      [existing.rows[0].id, req.controlActor.source, req.params.slug, JSON.stringify(d), d.triggeredBy || req.controlActor.email],
    );
  });
  res.json({ ok: true, geofence: d });
});

app.get('/api/ops/events', async (_req, res) => {
  const items = await withPlatformTx(async (client) => {
    const result = await client.query(
      `SELECT e.id, o.slug AS "tenantSlug", e.source, e.action, e.target,
              e.previous_value AS "previousValue", e.new_value AS "newValue",
              e.triggered_by AS "triggeredBy", e.status, e.created_at AS "createdAt"
       FROM ops_events e
       LEFT JOIN organizations o ON o.id = e.org_id
       ORDER BY e.created_at DESC LIMIT 100`,
    );
    return result.rows;
  });
  res.json({ items });
});

app.post('/api/ops/events', async (req: any, res) => {
  const { action = 'manual_event', target = 'all', newValue = {}, triggeredBy } = req.body || {};
  await withPlatformTx(async (client) => {
    await client.query(
      `INSERT INTO ops_events (source, action, target, new_value, triggered_by)
       VALUES ($1, $2, $3, $4::jsonb, $5)`,
      [req.controlActor.source, action, target, JSON.stringify(newValue), triggeredBy || req.controlActor.email],
    );
  });
  res.status(201).json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`[ops-service] stoneBridgeOne Control Plane listening on :${PORT}`);
});
