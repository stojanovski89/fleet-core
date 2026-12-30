import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { z } from 'zod';
import { checkDbHealth, withPlatformTx, withTenantTx } from '@fleet-core/db';
import {
  DOCUMENTS_BUCKET,
  buildTenantS3Key,
  uploadBufferToS3,
  createPresignedDownloadUrl,
} from '@fleet-core/s3';
import {
  calculateDriverPay,
  requireTenantContext,
  validateUploadMagicBytes,
  type TenantRequestContext,
  type ComplianceGateResult,
} from '@fleet-core/shared';

const app = express();
app.disable('x-powered-by');
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '5mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

const PORT = Number(process.env.TRIPS_SERVICE_PORT || 8086);

function mapTrip(r: any) {
  return {
    ...r,
    routeMiles: Number(r.routeMiles || 0),
    bonusMiles: Number(r.bonusMiles || 0),
    ratePerMile: Number(r.ratePerMile || 0),
    loadRevenue: Number(r.loadRevenue || 0),
    driverPercent: Number(r.driverPercent || 0),
    flatRate: Number(r.flatRate || 0),
    accessorialPay: Number(r.accessorialPay || 0),
    totalDriverPay: Number(r.totalDriverPay || 0),
    detentionMinutes: Number(r.detentionMinutes || 0),
  };
}

app.get('/health', async (_req, res) => {
  const dbOk = await checkDbHealth();
  res.status(dbOk ? 200 : 503).json({
    service: 'trips-service',
    app: 'Drop Bridge',
    db: dbOk ? 'connected' : 'error',
  });
});

const dropBridgeGuard = requireTenantContext({ requiredApp: 'drop_bridge' });
const dispatchWriteGuard = requireTenantContext({
  requiredApp: 'drop_bridge',
  allowedRoles: ['tenant_admin', 'fleet_manager', 'dispatcher'],
});
const accountingGuard = requireTenantContext({
  requiredApp: 'drop_bridge',
  allowedRoles: ['tenant_admin', 'fleet_manager', 'accountant', 'dispatcher'],
});

// ---------------------------------------------------------------------------
// 1. Pre-Dispatch Compliance Gate (Links Drop Bridge <-> Permit Vault!)
// ---------------------------------------------------------------------------
async function evaluateUnitCompliance(ctx: TenantRequestContext, unitNumber: string): Promise<ComplianceGateResult> {
  if (!ctx.entitlements.includes('permit_vault')) {
    return {
      unitNumber,
      checked: false,
      readyToDispatch: true,
      expiredDocs: [],
      missingRequiredModules: [],
      paperRequiredDocs: [],
    };
  }

  return withTenantTx(ctx.orgId, async (client) => {
    const [expiredRes, missingRes, paperRes] = await Promise.all([
      client.query<{ title: string; module_name: string; expiration_date: string }>(
        `SELECT d.title, m.name AS module_name, d.expiration_date::text
         FROM documents d
         JOIN service_modules m ON m.id = d.service_module_id
         LEFT JOIN vehicles v ON v.id = d.vehicle_id
         WHERE d.org_id = $1 AND d.is_current = TRUE
           AND (v.unit_number = $2 OR d.vehicle_id IS NULL)
           AND d.expiration_date < CURRENT_DATE`,
        [ctx.orgId, unitNumber],
      ),
      client.query<{ name: string; slug: string }>(
        `SELECT m.name, m.slug
         FROM service_modules m
         WHERE m.org_id = $1 AND m.is_required = TRUE
           AND NOT EXISTS (
             SELECT 1 FROM documents d
             LEFT JOIN vehicles v ON v.id = d.vehicle_id
             WHERE d.org_id = $1 AND d.is_current = TRUE
               AND d.service_module_id = m.id
               AND (v.unit_number = $2 OR d.vehicle_id IS NULL)
           )`,
        [ctx.orgId, unitNumber],
      ),
      client.query<{ title: string; paper_requirement_reason: string }>(
        `SELECT d.title, COALESCE(d.paper_requirement_reason, 'Physical copy required in cab') AS paper_requirement_reason
         FROM documents d
         LEFT JOIN vehicles v ON v.id = d.vehicle_id
         WHERE d.org_id = $1 AND d.is_current = TRUE AND d.paper_required = TRUE
           AND (v.unit_number = $2 OR d.vehicle_id IS NULL)`,
        [ctx.orgId, unitNumber],
      ),
    ]);

    const expiredDocs = expiredRes.rows.map((r) => ({
      title: r.title,
      moduleName: r.module_name,
      expirationDate: r.expiration_date,
    }));
    const missingRequiredModules = missingRes.rows;
    const paperRequiredDocs = paperRes.rows.map((r) => ({
      title: r.title,
      reason: r.paper_requirement_reason,
    }));

    return {
      unitNumber,
      checked: true,
      readyToDispatch: expiredDocs.length === 0 && missingRequiredModules.length === 0,
      expiredDocs,
      missingRequiredModules,
      paperRequiredDocs,
    };
  });
}

app.get('/api/trips/compliance-check/:unitNumber', dropBridgeGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const gate = await evaluateUnitCompliance(ctx, req.params.unitNumber);
  res.json(gate);
});

// ---------------------------------------------------------------------------
// 2. List Trips (Drivers automatically scoped to ONLY their own assigned trips!)
// ---------------------------------------------------------------------------
app.get('/api/trips', dropBridgeGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const status = String(req.query.status || '').trim();
  const accountingStatus = String(req.query.accountingStatus || '').trim();
  const driverEmailParam = String(req.query.driverEmail || '').trim();
  const search = String(req.query.search || '').trim();

  const where: string[] = ['t.org_id = $1'];
  const params: unknown[] = [ctx.orgId];
  let idx = 2;

  // Drivers only see their own loads (strict least-privilege RBAC!)
  if (ctx.role === 'driver') {
    where.push(`LOWER(COALESCE(t.driver_email,'')) = LOWER($${idx++})`);
    params.push(ctx.email);
  } else if (driverEmailParam) {
    where.push(`LOWER(COALESCE(t.driver_email,'')) = LOWER($${idx++})`);
    params.push(driverEmailParam);
  }

  if (status) {
    where.push(`t.status = $${idx++}`);
    params.push(status);
  }
  if (accountingStatus) {
    where.push(`t.accounting_status = $${idx++}`);
    params.push(accountingStatus);
  }
  if (search) {
    where.push(
      `(t.load_number ILIKE $${idx} OR COALESCE(t.customer_name,'') ILIKE $${idx} OR COALESCE(t.unit_number,'') ILIKE $${idx} OR t.pickup_address ILIKE $${idx} OR t.delivery_address ILIKE $${idx})`,
    );
    params.push(`%${search}%`);
    idx++;
  }

  const [orgMeta, rows] = await Promise.all([
    withPlatformTx(async (client) => {
      const r = await client.query(
        `SELECT id, slug, geofence_radius_miles, geofence_dwell_minutes,
                geofence_checkout_debounce_minutes, geofence_battery_mode
         FROM organizations WHERE id = $1 LIMIT 1`,
        [ctx.orgId],
      );
      return r.rows[0];
    }),
    withTenantTx(ctx.orgId, async (client) => {
      const result = await client.query(
        `SELECT
           t.id, t.org_id AS "orgId", t.load_number AS "loadNumber",
           t.reference_number AS "referenceNumber", t.customer_name AS "customerName",
           t.status, t.accounting_status AS "accountingStatus",
           t.accounting_reviewed_by AS "accountingReviewedBy",
           t.accounting_reviewed_at AS "accountingReviewedAt",
           t.accounting_notes AS "accountingNotes",
           t.vehicle_id AS "vehicleId", t.unit_number AS "unitNumber",
           t.driver_email AS "driverEmail", t.driver_name AS "driverName",
           t.pickup_name AS "pickupName", t.pickup_address AS "pickupAddress",
           t.pickup_lat AS "pickupLat", t.pickup_lng AS "pickupLng",
           t.pickup_scheduled_at AS "pickupScheduledAt",
           t.delivery_name AS "deliveryName", t.delivery_address AS "deliveryAddress",
           t.delivery_lat AS "deliveryLat", t.delivery_lng AS "deliveryLng",
           t.delivery_scheduled_at AS "deliveryScheduledAt",
           t.route_miles AS "routeMiles", t.bonus_miles AS "bonusMiles",
           t.bonus_reason AS "bonusReason", t.pay_model AS "payModel",
           t.rate_per_mile AS "ratePerMile", t.load_revenue AS "loadRevenue",
           t.driver_percent AS "driverPercent", t.flat_rate AS "flatRate",
           t.accessorial_pay AS "accessorialPay", t.total_driver_pay AS "totalDriverPay",
           t.pickup_checkin_at AS "pickupCheckinAt", t.pickup_checkout_at AS "pickupCheckoutAt",
           t.pickup_checkin_source AS "pickupCheckinSource",
           t.delivery_checkin_at AS "deliveryCheckinAt", t.delivery_checkout_at AS "deliveryCheckoutAt",
           t.delivery_checkin_source AS "deliveryCheckinSource",
           t.detention_minutes AS "detentionMinutes",
           t.notes, t.completed_at AS "completedAt", t.updated_at AS "updatedAt",
           COUNT(b.id)::int AS "bolCount",
           COUNT(b.id) FILTER (WHERE b.review_status = 'approved')::int AS "approvedBolCount"
         FROM trips t
         LEFT JOIN bol_documents b ON b.trip_id = t.id
         WHERE ${where.join(' AND ')}
         GROUP BY t.id
         ORDER BY t.created_at DESC
         LIMIT 200`,
        params,
      );
      // Redact broker/customer load revenue from driver role responses
      return result.rows.map((r: any) => (ctx.role === 'driver' ? { ...r, loadRevenue: 0 } : r));
    }),
  ]);

  res.json({
    tenant: {
      id: ctx.orgId,
      slug: ctx.orgSlug,
      geofenceRadiusMiles: Number(orgMeta?.geofence_radius_miles ?? 0.5),
      geofenceDwellMinutes: Number(orgMeta?.geofence_dwell_minutes ?? 5),
      geofenceCheckoutDebounceMinutes: Number(orgMeta?.geofence_checkout_debounce_minutes ?? 3),
      geofenceBatteryMode: orgMeta?.geofence_battery_mode || 'balanced',
    },
    items: rows.map(mapTrip),
  });
});

// ---------------------------------------------------------------------------
// 3. Drop Bridge Accounting & Settlements Summary + CSV Export (Office Roles Only!)
// ---------------------------------------------------------------------------
app.get('/api/trips/accounting/summary', accountingGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const s = await withTenantTx(ctx.orgId, async (client) => {
    const result = await client.query(
      `SELECT
         COUNT(*)::int AS "totalTrips",
         COUNT(*) FILTER (WHERE status IN ('delivered','completed'))::int AS "completedTrips",
         COUNT(*) FILTER (WHERE status IN ('assigned','en_route_pickup','at_pickup','in_transit','at_delivery'))::int AS "activeTrips",
         COUNT(*) FILTER (WHERE accounting_status = 'pending_review')::int AS "pendingReviewCount",
         COUNT(*) FILTER (WHERE accounting_status IN ('verified','ready_to_bill'))::int AS "readyToBillCount",
         COUNT(*) FILTER (WHERE accounting_status = 'settled')::int AS "settledCount",
         COALESCE(SUM(load_revenue), 0)::numeric(12,2) AS "totalRevenue",
         COALESCE(SUM(route_miles), 0)::numeric(12,2) AS "totalRouteMiles",
         COALESCE(SUM(bonus_miles), 0)::numeric(12,2) AS "totalBonusMiles",
         COALESCE(SUM(total_driver_pay), 0)::numeric(12,2) AS "totalDriverPay",
         COALESCE(SUM(accessorial_pay), 0)::numeric(12,2) AS "totalAccessorials",
         COALESCE(SUM(detention_minutes), 0)::int AS "totalDetentionMinutes",
         COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM bol_documents b WHERE b.trip_id = trips.id AND b.doc_type IN ('bol','pod')))::int AS "tripsWithBol"
       FROM trips WHERE org_id = $1`,
      [ctx.orgId],
    );
    return result.rows[0];
  });
  const revenue = Number(s.totalRevenue);
  const driverPay = Number(s.totalDriverPay);
  res.json({
    ...s,
    totalRevenue: revenue,
    totalRouteMiles: Number(s.totalRouteMiles),
    totalBonusMiles: Number(s.totalBonusMiles),
    totalPaidMiles: Number(s.totalRouteMiles) + Number(s.totalBonusMiles),
    totalDriverPay: driverPay,
    totalAccessorials: Number(s.totalAccessorials),
    grossMargin: Math.round((revenue - driverPay) * 100) / 100,
    marginPercent: revenue > 0 ? Math.round(((revenue - driverPay) / revenue) * 1000) / 10 : 0,
  });
});

app.get('/api/trips/accounting/export.csv', accountingGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const rows = await withTenantTx(ctx.orgId, async (client) => {
    const result = await client.query(
      `SELECT t.load_number, t.customer_name, t.status, t.accounting_status, t.unit_number, t.driver_name,
              t.pickup_address, t.delivery_address, t.route_miles, t.bonus_miles,
              t.pay_model, t.rate_per_mile, t.driver_percent, t.load_revenue,
              t.accessorial_pay, t.total_driver_pay, t.detention_minutes,
              t.pickup_checkin_at, t.delivery_checkout_at,
              (SELECT COUNT(*) FROM bol_documents b WHERE b.trip_id = t.id) AS bol_count,
              (SELECT COUNT(*) FROM bol_documents b WHERE b.trip_id = t.id AND b.review_status = 'approved') AS approved_bol_count
       FROM trips t WHERE t.org_id = $1 ORDER BY t.created_at DESC`,
      [ctx.orgId],
    );
    return result.rows;
  });
  const headers = [
    'Load#','Customer','TripStatus','AccountingStatus','Unit#','Driver','Pickup','Delivery',
    'RouteMiles','BonusMiles','TotalPaidMiles','PayModel','CPM','Percent',
    'LoadRevenue','Accessorials','TotalDriverPay','DetentionMin','PickupCheckIn','DeliveryCheckOut','UploadedDocs','ApprovedDocs',
  ];
  const escape = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    headers.join(','),
    ...rows.map((r: any) =>
      [
        r.load_number, r.customer_name, r.status, r.accounting_status, r.unit_number, r.driver_name,
        r.pickup_address, r.delivery_address, r.route_miles, r.bonus_miles,
        Number(r.route_miles) + Number(r.bonus_miles), r.pay_model, r.rate_per_mile,
        r.driver_percent, r.load_revenue, r.accessorial_pay, r.total_driver_pay,
        r.detention_minutes, r.pickup_checkin_at, r.delivery_checkout_at, r.bol_count, r.approved_bol_count,
      ]
        .map(escape)
        .join(','),
    ),
  ];
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="dropbridge-settlements-${ctx.orgSlug}.csv"`);
  res.send(lines.join('\n'));
});

// ---------------------------------------------------------------------------
// 4. Create & Update Trips (with Pre-Dispatch Compliance Gate Check!)
// ---------------------------------------------------------------------------
const TripInputSchema = z.object({
  loadNumber: z.string().min(1),
  referenceNumber: z.string().optional().nullable(),
  customerName: z.string().optional().nullable(),
  status: z.enum(['planned','assigned','en_route_pickup','at_pickup','in_transit','at_delivery','delivered','completed','cancelled']).default('assigned'),
  unitNumber: z.string().optional().nullable(),
  driverEmail: z.string().optional().nullable(),
  driverName: z.string().optional().nullable(),
  pickupName: z.string().min(1),
  pickupAddress: z.string().min(1),
  pickupLat: z.number().optional().nullable(),
  pickupLng: z.number().optional().nullable(),
  pickupScheduledAt: z.string().optional().nullable(),
  deliveryName: z.string().min(1),
  deliveryAddress: z.string().min(1),
  deliveryLat: z.number().optional().nullable(),
  deliveryLng: z.number().optional().nullable(),
  deliveryScheduledAt: z.string().optional().nullable(),
  routeMiles: z.number().min(0).default(0),
  bonusMiles: z.number().min(0).default(0),
  bonusReason: z.string().optional().nullable(),
  payModel: z.enum(['per_mile','percent_of_load','flat']).default('per_mile'),
  ratePerMile: z.number().min(0).default(0.65),
  loadRevenue: z.number().min(0).default(0),
  driverPercent: z.number().min(0).max(100).default(25),
  flatRate: z.number().min(0).default(0),
  accessorialPay: z.number().min(0).default(0),
  notes: z.string().optional().nullable(),
});

app.post('/api/trips', dispatchWriteGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const parsed = TripInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid trip payload', details: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  const totalPay = calculateDriverPay({
    payModel: d.payModel,
    routeMiles: d.routeMiles,
    bonusMiles: d.bonusMiles,
    ratePerMile: d.ratePerMile,
    loadRevenue: d.loadRevenue,
    driverPercent: d.driverPercent,
    flatRate: d.flatRate,
    accessorialPay: d.accessorialPay,
  });

  const complianceGate = d.unitNumber ? await evaluateUnitCompliance(ctx, d.unitNumber) : null;

  const trip = await withTenantTx(ctx.orgId, async (client) => {
    let vehicleId: string | null = null;
    if (d.unitNumber) {
      const vRes = await client.query<{ id: string }>(
        `SELECT id FROM vehicles WHERE org_id = $1 AND unit_number = $2 LIMIT 1`,
        [ctx.orgId, d.unitNumber],
      );
      vehicleId = vRes.rows[0]?.id ?? null;
    }

    const inserted = await client.query(
      `INSERT INTO trips (
         org_id, load_number, reference_number, customer_name, status,
         vehicle_id, unit_number, driver_email, driver_name,
         pickup_name, pickup_address, pickup_lat, pickup_lng, pickup_scheduled_at,
         delivery_name, delivery_address, delivery_lat, delivery_lng, delivery_scheduled_at,
         route_miles, bonus_miles, bonus_reason, pay_model, rate_per_mile,
         load_revenue, driver_percent, flat_rate, accessorial_pay, total_driver_pay, notes
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30)
       RETURNING id, load_number AS "loadNumber", total_driver_pay AS "totalDriverPay"`,
      [
        ctx.orgId, d.loadNumber, d.referenceNumber ?? null, d.customerName ?? null, d.status,
        vehicleId, d.unitNumber ?? null, d.driverEmail ?? null, d.driverName ?? null,
        d.pickupName, d.pickupAddress, d.pickupLat ?? null, d.pickupLng ?? null, d.pickupScheduledAt ?? null,
        d.deliveryName, d.deliveryAddress, d.deliveryLat ?? null, d.deliveryLng ?? null, d.deliveryScheduledAt ?? null,
        d.routeMiles, d.bonusMiles, d.bonusReason ?? null, d.payModel, d.ratePerMile,
        d.loadRevenue, d.driverPercent, d.flatRate, d.accessorialPay, totalPay, d.notes ?? null,
      ],
    );
    return inserted.rows[0];
  });

  res.status(201).json({ trip, complianceGate });
});

app.put('/api/trips/:id', dispatchWriteGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const updated = await withTenantTx(ctx.orgId, async (client) => {
    const existingRes = await client.query(`SELECT * FROM trips WHERE id = $1 AND org_id = $2`, [
      req.params.id,
      ctx.orgId,
    ]);
    if (!existingRes.rowCount) return null;
    const ex = existingRes.rows[0];
    const merged = {
      status: req.body.status ?? ex.status,
      routeMiles: Number(req.body.routeMiles ?? ex.route_miles),
      bonusMiles: Number(req.body.bonusMiles ?? ex.bonus_miles),
      bonusReason: req.body.bonusReason ?? ex.bonus_reason,
      payModel: req.body.payModel ?? ex.pay_model,
      ratePerMile: Number(req.body.ratePerMile ?? ex.rate_per_mile),
      loadRevenue: Number(req.body.loadRevenue ?? ex.load_revenue),
      driverPercent: Number(req.body.driverPercent ?? ex.driver_percent),
      flatRate: Number(req.body.flatRate ?? ex.flat_rate),
      accessorialPay: Number(req.body.accessorialPay ?? ex.accessorial_pay),
      notes: req.body.notes ?? ex.notes,
    };
    const totalPay = calculateDriverPay(merged);

    const upd = await client.query(
      `UPDATE trips SET
         status = $2, route_miles = $3, bonus_miles = $4, bonus_reason = $5,
         pay_model = $6, rate_per_mile = $7, load_revenue = $8, driver_percent = $9,
         flat_rate = $10, accessorial_pay = $11, total_driver_pay = $12,
         notes = $13, completed_at = CASE WHEN $2 IN ('completed','delivered') THEN COALESCE(completed_at, NOW()) ELSE completed_at END,
         updated_at = NOW()
       WHERE id = $1 AND org_id = $14
       RETURNING id, load_number AS "loadNumber", status, accounting_status AS "accountingStatus",
                 route_miles AS "routeMiles", bonus_miles AS "bonusMiles", total_driver_pay AS "totalDriverPay"`,
      [
        req.params.id, merged.status, merged.routeMiles, merged.bonusMiles, merged.bonusReason,
        merged.payModel, merged.ratePerMile, merged.loadRevenue, merged.driverPercent,
        merged.flatRate, merged.accessorialPay, totalPay, merged.notes, ctx.orgId,
      ],
    );
    return upd.rows[0];
  });
  if (!updated) {
    res.status(404).json({ error: 'Trip not found' });
    return;
  }
  res.json({ trip: mapTrip(updated) });
});

// Accounting workflow status update (Accounting / Admin approves for billing & settlement!)
app.put('/api/trips/:id/accounting', accountingGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const Schema = z.object({
    accountingStatus: z.enum(['pending_docs', 'pending_review', 'verified', 'ready_to_bill', 'settled', 'disputed']),
    accountingNotes: z.string().max(500).optional().nullable(),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid accounting status payload' });
    return;
  }
  const updated = await withTenantTx(ctx.orgId, async (client) => {
    const r = await client.query(
      `UPDATE trips SET
         accounting_status = $2,
         accounting_notes = COALESCE($3, accounting_notes),
         accounting_reviewed_by = $4,
         accounting_reviewed_at = NOW(),
         updated_at = NOW()
       WHERE id = $1 AND org_id = $5
       RETURNING id, load_number AS "loadNumber", accounting_status AS "accountingStatus",
                 accounting_reviewed_by AS "accountingReviewedBy", accounting_reviewed_at AS "accountingReviewedAt"`,
      [req.params.id, parsed.data.accountingStatus, parsed.data.accountingNotes ?? null, ctx.email, ctx.orgId],
    );
    if (r.rowCount) {
      await client.query(
        `INSERT INTO audit_logs (org_id, actor_email, action, entity_type, entity_id, details)
         VALUES ($1, $2, 'accounting_status_updated', 'trip', $3, $4::jsonb)`,
        [ctx.orgId, ctx.email, req.params.id, JSON.stringify(parsed.data)],
      );
    }
    return r.rows[0] || null;
  });
  if (!updated) {
    res.status(404).json({ error: 'Trip not found' });
    return;
  }
  res.json({ trip: updated });
});

// ---------------------------------------------------------------------------
// 5. Driver BOL/POD/Receipt Scanner Uploads + Dispatch/Accounting Review Side
// ---------------------------------------------------------------------------
app.get('/api/trips/:id/bols', dropBridgeGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const rows = await withTenantTx(ctx.orgId, async (client) => {
    const tripCheck = await client.query<{ driver_email: string | null }>(
      `SELECT driver_email FROM trips WHERE id = $1 AND org_id = $2`,
      [req.params.id, ctx.orgId],
    );
    if (!tripCheck.rowCount) return null;
    if (ctx.role === 'driver' && (tripCheck.rows[0].driver_email || '').toLowerCase() !== ctx.email.toLowerCase()) {
      return 'FORBIDDEN' as const;
    }

    const result = await client.query(
      `SELECT id, trip_id AS "tripId", doc_type AS "docType", title, s3_bucket AS "s3Bucket",
              s3_key AS "s3Key", original_filename AS "originalFilename", mime_type AS "mimeType",
              file_size_bytes::bigint AS "fileSizeBytes", uploaded_via AS "uploadedVia",
              uploaded_by_email AS "uploadedByEmail",
              review_status AS "reviewStatus", reviewed_by AS "reviewedBy",
              reviewed_at AS "reviewedAt", review_notes AS "reviewNotes",
              created_at AS "createdAt"
       FROM bol_documents WHERE trip_id = $1 AND org_id = $2 ORDER BY created_at DESC`,
      [req.params.id, ctx.orgId],
    );
    return result.rows;
  });

  if (rows === null) {
    res.status(404).json({ error: 'Trip not found' });
    return;
  }
  if (rows === 'FORBIDDEN') {
    res.status(403).json({ error: 'Drivers may only view paperwork for their own assigned trips' });
    return;
  }

  const items = await Promise.all(
    rows.map(async (r: any) => {
      const downloadUrl = await createPresignedDownloadUrl(r.s3Bucket, r.s3Key, 180, r.originalFilename).catch(() => undefined);
      return { ...r, downloadUrl };
    }),
  );
  res.json({ items });
});

app.post('/api/trips/:id/bols', dropBridgeGuard, upload.single('file'), async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'File is required' });
    return;
  }

  const magic = validateUploadMagicBytes(file.buffer, ['pdf', 'png', 'jpeg', 'webp']);
  if (!magic.valid || !magic.detectedMime) {
    res.status(400).json({ error: magic.error || 'Only PDF, PNG, JPEG, or WebP scans are allowed' });
    return;
  }

  const quotaOk = await withPlatformTx(async (client) => {
    const q = await client.query<{ s3_quota_gb: string; s3_used_bytes: string }>(
      `SELECT s3_quota_gb, s3_used_bytes FROM organizations WHERE id = $1`,
      [ctx.orgId],
    );
    if (!q.rowCount) return false;
    return Number(q.rows[0].s3_used_bytes) + file.size <= Number(q.rows[0].s3_quota_gb) * 1024 * 1024 * 1024;
  });
  if (!quotaOk) {
    res.status(413).json({ error: 'Tenant S3 storage quota exceeded' });
    return;
  }

  const trip = await withTenantTx(ctx.orgId, async (client) => {
    const r = await client.query<{ id: string; load_number: string; driver_email: string | null }>(
      `SELECT id, load_number, driver_email FROM trips WHERE id = $1 AND org_id = $2`,
      [req.params.id, ctx.orgId],
    );
    return r.rows[0] || null;
  });
  if (!trip) {
    res.status(404).json({ error: 'Trip not found' });
    return;
  }
  if (ctx.role === 'driver' && (trip.driver_email || '').toLowerCase() !== ctx.email.toLowerCase()) {
    res.status(403).json({ error: 'Cannot upload delivery paperwork to another driver trip' });
    return;
  }

  const docType = String(req.body.docType || 'bol');
  const title = String(req.body.title || `${docType.toUpperCase()} — ${trip.load_number}`);
  const uploadedVia = String(req.body.uploadedVia || (ctx.role === 'driver' ? 'android_scanner' : 'client_portal'));

  const s3Key = buildTenantS3Key(ctx.orgSlug, 'drop_bridge', `loads/${trip.load_number}/${docType}`, file.originalname);
  const checksum = crypto.createHash('sha256').update(file.buffer).digest('hex');

  await uploadBufferToS3(DOCUMENTS_BUCKET, s3Key, file.buffer, magic.detectedMime);
  await withPlatformTx(async (client) => {
    await client.query(`UPDATE organizations SET s3_used_bytes = s3_used_bytes + $2 WHERE id = $1`, [ctx.orgId, file.size]);
  });

  const bol = await withTenantTx(ctx.orgId, async (client) => {
    const inserted = await client.query(
      `INSERT INTO bol_documents (
         org_id, trip_id, doc_type, title, s3_bucket, s3_key,
         original_filename, mime_type, file_size_bytes, sha256_checksum,
         uploaded_by_email, uploaded_via, review_status
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'pending')
       RETURNING id, doc_type AS "docType", title, s3_key AS "s3Key", review_status AS "reviewStatus"`,
      [
        ctx.orgId, trip.id, docType, title, DOCUMENTS_BUCKET, s3Key,
        file.originalname, magic.detectedMime, file.size, checksum, ctx.email, uploadedVia,
      ],
    );
    // Automatically advance trip into Accounting's review queue!
    await client.query(
      `UPDATE trips
       SET accounting_status = CASE WHEN accounting_status = 'pending_docs' THEN 'pending_review' ELSE accounting_status END,
           updated_at = NOW()
       WHERE id = $1 AND org_id = $2`,
      [trip.id, ctx.orgId],
    );
    return inserted.rows[0];
  });

  res.status(201).json({ bol });
});

// Accounting / Dispatch reviews & approves/rejects a driver-uploaded BOL/POD
app.put('/api/trips/:tripId/bols/:bolId/review', accountingGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const Schema = z.object({
    reviewStatus: z.enum(['approved', 'rejected', 'pending']),
    reviewNotes: z.string().max(400).optional().nullable(),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid review payload' });
    return;
  }

  const updated = await withTenantTx(ctx.orgId, async (client) => {
    const r = await client.query(
      `UPDATE bol_documents SET
         review_status = $3,
         review_notes = COALESCE($4, review_notes),
         reviewed_by = $5,
         reviewed_at = NOW()
       WHERE id = $1 AND trip_id = $2 AND org_id = $6
       RETURNING id, trip_id AS "tripId", review_status AS "reviewStatus", reviewed_by AS "reviewedBy", reviewed_at AS "reviewedAt"`,
      [req.params.bolId, req.params.tripId, parsed.data.reviewStatus, parsed.data.reviewNotes ?? null, ctx.email, ctx.orgId],
    );
    if (!r.rowCount) return null;

    if (parsed.data.reviewStatus === 'approved') {
      await client.query(
        `UPDATE trips
         SET accounting_status = CASE WHEN accounting_status IN ('pending_docs','pending_review') THEN 'verified' ELSE accounting_status END,
             accounting_reviewed_by = $3,
             accounting_reviewed_at = NOW(),
             updated_at = NOW()
         WHERE id = $1 AND org_id = $2`,
        [req.params.tripId, ctx.orgId, ctx.email],
      );
    }
    return r.rows[0];
  });
  if (!updated) {
    res.status(404).json({ error: 'BOL document not found' });
    return;
  }
  res.json({ bol: updated });
});

// 1-Click Settlement / Factoring Packet Metadata
app.get('/api/trips/:id/settlement-packet', accountingGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const packet = await withTenantTx(ctx.orgId, async (client) => {
    const tripRes = await client.query(
      `SELECT id, load_number AS "loadNumber", customer_name AS "customerName", status,
              accounting_status AS "accountingStatus", unit_number AS "unitNumber",
              driver_name AS "driverName", pickup_name AS "pickupName", pickup_address AS "pickupAddress",
              delivery_name AS "deliveryName", delivery_address AS "deliveryAddress",
              route_miles AS "routeMiles", bonus_miles AS "bonusMiles", pay_model AS "payModel",
              load_revenue AS "loadRevenue", accessorial_pay AS "accessorialPay",
              total_driver_pay AS "totalDriverPay", detention_minutes AS "detentionMinutes",
              pickup_checkin_at AS "pickupCheckinAt", pickup_checkout_at AS "pickupCheckoutAt",
              delivery_checkin_at AS "deliveryCheckinAt", delivery_checkout_at AS "deliveryCheckoutAt"
       FROM trips WHERE id = $1 AND org_id = $2`,
      [req.params.id, ctx.orgId],
    );
    if (!tripRes.rowCount) return null;

    const bolsRes = await client.query(
      `SELECT id, doc_type AS "docType", title, original_filename AS "originalFilename",
              s3_bucket AS "s3Bucket", s3_key AS "s3Key", sha256_checksum AS "sha256Checksum",
              review_status AS "reviewStatus", uploaded_via AS "uploadedVia", created_at AS "createdAt"
       FROM bol_documents WHERE trip_id = $1 AND org_id = $2 ORDER BY created_at ASC`,
      [req.params.id, ctx.orgId],
    );
    const geoRes = await client.query(
      `SELECT stop_type AS "stopType", event_type AS "eventType", dwell_minutes_observed AS "dwellMinutesObserved",
              created_at AS "createdAt"
       FROM geofence_events WHERE trip_id = $1 AND org_id = $2 ORDER BY created_at ASC`,
      [req.params.id, ctx.orgId],
    );

    return { trip: mapTrip(tripRes.rows[0]), rawBols: bolsRes.rows, geofenceProof: geoRes.rows };
  });

  if (!packet) {
    res.status(404).json({ error: 'Trip not found' });
    return;
  }

  const documents = await Promise.all(
    packet.rawBols.map(async (b: any) => ({
      ...b,
      downloadUrl: await createPresignedDownloadUrl(b.s3Bucket, b.s3Key, 300, b.originalFilename).catch(() => undefined),
    })),
  );

  res.json({
    generatedAt: new Date().toISOString(),
    platform: 'stoneBridgeOne — Drop Bridge',
    trip: packet.trip,
    documents,
    geofenceProof: packet.geofenceProof,
  });
});

// ---------------------------------------------------------------------------
// 6. Battery-Smart Geofence Auto Check-In / Check-Out Event Log
// ---------------------------------------------------------------------------
app.post('/api/trips/:id/geofence-event', dropBridgeGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const Schema = z.object({
    stopType: z.enum(['pickup', 'delivery']),
    eventType: z.enum(['ENTER', 'DWELL_CHECKIN', 'EXIT_CHECKOUT', 'IGNORED_PASSBY']),
    lat: z.number().optional(),
    lng: z.number().optional(),
    distanceMiles: z.number().optional(),
    dwellMinutesObserved: z.number().optional(),
    batteryPercent: z.number().int().min(0).max(100).optional(),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid geofence event' });
    return;
  }

  const orgThresholds = await withPlatformTx(async (client) => {
    const r = await client.query<{ geofence_radius_miles: string; geofence_dwell_minutes: number }>(
      `SELECT geofence_radius_miles, geofence_dwell_minutes FROM organizations WHERE id = $1`,
      [ctx.orgId],
    );
    return r.rows[0];
  });
  const radius = Number(orgThresholds?.geofence_radius_miles ?? 0.5);
  const dwellMin = Number(orgThresholds?.geofence_dwell_minutes ?? 5);

  const e = parsed.data;
  let effectiveEvent = e.eventType;
  if (e.eventType === 'DWELL_CHECKIN' && e.dwellMinutesObserved !== undefined && e.dwellMinutesObserved < dwellMin) {
    effectiveEvent = 'IGNORED_PASSBY';
  }

  const found = await withTenantTx(ctx.orgId, async (client) => {
    const tripRes = await client.query<{ id: string }>(
      `SELECT id FROM trips WHERE id = $1 AND org_id = $2`,
      [req.params.id, ctx.orgId],
    );
    if (!tripRes.rowCount) return false;

    await client.query(
      `INSERT INTO geofence_events (
         org_id, trip_id, stop_type, event_type, lat, lng,
         distance_miles, dwell_minutes_observed, radius_threshold_miles,
         dwell_threshold_minutes, battery_percent
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        ctx.orgId, req.params.id, e.stopType, effectiveEvent, e.lat ?? null, e.lng ?? null,
        e.distanceMiles ?? null, e.dwellMinutesObserved ?? null, radius, dwellMin, e.batteryPercent ?? null,
      ],
    );

    if (effectiveEvent === 'DWELL_CHECKIN') {
      if (e.stopType === 'pickup') {
        await client.query(
          `UPDATE trips SET pickup_checkin_at = COALESCE(pickup_checkin_at, NOW()), pickup_checkin_source = 'geofence_auto', status = 'at_pickup', updated_at = NOW() WHERE id = $1 AND org_id = $2`,
          [req.params.id, ctx.orgId],
        );
      } else {
        await client.query(
          `UPDATE trips SET delivery_checkin_at = COALESCE(delivery_checkin_at, NOW()), delivery_checkin_source = 'geofence_auto', status = 'at_delivery', updated_at = NOW() WHERE id = $1 AND org_id = $2`,
          [req.params.id, ctx.orgId],
        );
      }
    } else if (effectiveEvent === 'EXIT_CHECKOUT') {
      if (e.stopType === 'pickup') {
        await client.query(
          `UPDATE trips SET
             pickup_checkout_at = NOW(), status = 'in_transit',
             detention_minutes = detention_minutes + GREATEST(0, COALESCE(EXTRACT(EPOCH FROM (NOW() - pickup_checkin_at))::int / 60 - 120, 0)),
             updated_at = NOW()
           WHERE id = $1 AND org_id = $2`,
          [req.params.id, ctx.orgId],
        );
      } else {
        await client.query(
          `UPDATE trips SET
             delivery_checkout_at = NOW(), status = 'delivered',
             detention_minutes = detention_minutes + GREATEST(0, COALESCE(EXTRACT(EPOCH FROM (NOW() - delivery_checkin_at))::int / 60 - 120, 0)),
             completed_at = COALESCE(completed_at, NOW()),
             updated_at = NOW()
           WHERE id = $1 AND org_id = $2`,
          [req.params.id, ctx.orgId],
        );
      }
    }
    return true;
  });

  if (!found) {
    res.status(404).json({ error: 'Trip not found' });
    return;
  }

  res.json({ ok: true, appliedEvent: effectiveEvent, thresholds: { radiusMiles: radius, dwellMinutes: dwellMin } });
});

app.get('/api/trips/:id/geofence-events', dropBridgeGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const items = await withTenantTx(ctx.orgId, async (client) => {
    const result = await client.query(
      `SELECT id, stop_type AS "stopType", event_type AS "eventType",
              distance_miles AS "distanceMiles", dwell_minutes_observed AS "dwellMinutesObserved",
              radius_threshold_miles AS "radiusThresholdMiles", dwell_threshold_minutes AS "dwellThresholdMinutes",
              battery_percent AS "batteryPercent", created_at AS "createdAt"
       FROM geofence_events WHERE trip_id = $1 AND org_id = $2 ORDER BY created_at DESC LIMIT 50`,
      [req.params.id, ctx.orgId],
    );
    return result.rows;
  });
  res.json({ items });
});

app.listen(PORT, () => {
  console.log(`[trips-service] Drop Bridge (Scanner + Dispatch + Accounting) listening on :${PORT}`);
});
