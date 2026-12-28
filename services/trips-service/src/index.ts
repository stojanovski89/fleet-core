import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { z } from 'zod';
import { query, checkDbHealth } from '@fleet-core/db';
import {
  DOCUMENTS_BUCKET,
  uploadBufferToS3,
  createPresignedDownloadUrl,
} from '@fleet-core/s3';
import { calculateDriverPay } from '@fleet-core/shared';

const app = express();
app.use(cors());
app.use(express.json({ limit: '5mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

const PORT = Number(process.env.TRIPS_SERVICE_PORT || 8086);

async function resolveTenant(req: express.Request): Promise<{
  id: string;
  slug: string;
  s3_prefix: string;
  geofence_radius_miles: number;
  geofence_dwell_minutes: number;
  geofence_checkout_debounce_minutes: number;
  geofence_battery_mode: string;
}> {
  const headerTenant = String(req.headers['x-tenant-id'] || req.query.tenantId || '').trim();
  const res = headerTenant
    ? await query(
        `SELECT id, slug, COALESCE(s3_prefix, 'tenants/' || slug || '/') AS s3_prefix,
                geofence_radius_miles, geofence_dwell_minutes,
                geofence_checkout_debounce_minutes, geofence_battery_mode
         FROM organizations WHERE id::text = $1 OR slug = $1 LIMIT 1`,
        [headerTenant],
      )
    : await query(
        `SELECT id, slug, COALESCE(s3_prefix, 'tenants/' || slug || '/') AS s3_prefix,
                geofence_radius_miles, geofence_dwell_minutes,
                geofence_checkout_debounce_minutes, geofence_battery_mode
         FROM organizations ORDER BY created_at ASC LIMIT 1`,
      );
  if (!res.rowCount) throw new Error('Organization/tenant not found');
  return res.rows[0] as any;
}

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
  res.status(dbOk ? 200 : 503).json({ service: 'trips-service', db: dbOk ? 'connected' : 'error' });
});

// List trips for active tenant
app.get('/api/trips', async (req, res) => {
  const tenant = await resolveTenant(req);
  const status = String(req.query.status || '').trim();
  const driverEmail = String(req.query.driverEmail || '').trim();
  const search = String(req.query.search || '').trim();

  const where: string[] = ['t.org_id = $1'];
  const params: unknown[] = [tenant.id];
  let idx = 2;

  if (status) {
    where.push(`t.status = $${idx++}`);
    params.push(status);
  }
  if (driverEmail) {
    where.push(`LOWER(COALESCE(t.driver_email,'')) = LOWER($${idx++})`);
    params.push(driverEmail);
  }
  if (search) {
    where.push(`(t.load_number ILIKE $${idx} OR COALESCE(t.customer_name,'') ILIKE $${idx} OR COALESCE(t.unit_number,'') ILIKE $${idx} OR t.pickup_address ILIKE $${idx} OR t.delivery_address ILIKE $${idx})`);
    params.push(`%${search}%`);
    idx++;
  }

  const result = await query(
    `SELECT
       t.id, t.org_id AS "orgId", t.load_number AS "loadNumber",
       t.reference_number AS "referenceNumber", t.customer_name AS "customerName",
       t.status, t.vehicle_id AS "vehicleId", t.unit_number AS "unitNumber",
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
       COUNT(b.id)::int AS "bolCount"
     FROM trips t
     LEFT JOIN bol_documents b ON b.trip_id = t.id
     WHERE ${where.join(' AND ')}
     GROUP BY t.id
     ORDER BY t.created_at DESC
     LIMIT 200`,
    params,
  );

  res.json({
    tenant: {
      id: tenant.id,
      slug: tenant.slug,
      geofenceRadiusMiles: Number(tenant.geofence_radius_miles),
      geofenceDwellMinutes: Number(tenant.geofence_dwell_minutes),
      geofenceCheckoutDebounceMinutes: Number(tenant.geofence_checkout_debounce_minutes),
      geofenceBatteryMode: tenant.geofence_battery_mode,
    },
    items: result.rows.map(mapTrip),
  });
});

// Accounting summary for completed / delivered loads
app.get('/api/trips/accounting/summary', async (req, res) => {
  const tenant = await resolveTenant(req);
  const result = await query(
    `SELECT
       COUNT(*)::int AS "totalTrips",
       COUNT(*) FILTER (WHERE status IN ('delivered','completed'))::int AS "completedTrips",
       COUNT(*) FILTER (WHERE status IN ('assigned','en_route_pickup','at_pickup','in_transit','at_delivery'))::int AS "activeTrips",
       COALESCE(SUM(load_revenue), 0)::numeric(12,2) AS "totalRevenue",
       COALESCE(SUM(route_miles), 0)::numeric(12,2) AS "totalRouteMiles",
       COALESCE(SUM(bonus_miles), 0)::numeric(12,2) AS "totalBonusMiles",
       COALESCE(SUM(total_driver_pay), 0)::numeric(12,2) AS "totalDriverPay",
       COALESCE(SUM(accessorial_pay), 0)::numeric(12,2) AS "totalAccessorials",
       COALESCE(SUM(detention_minutes), 0)::int AS "totalDetentionMinutes",
       COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM bol_documents b WHERE b.trip_id = trips.id AND b.doc_type IN ('bol','pod')))::int AS "tripsWithBol"
     FROM trips WHERE org_id = $1`,
    [tenant.id],
  );
  const s = result.rows[0];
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

// Accounting CSV Export (quick import into QuickBooks / accounting tools)
app.get('/api/trips/accounting/export.csv', async (req, res) => {
  const tenant = await resolveTenant(req);
  const result = await query(
    `SELECT t.load_number, t.customer_name, t.status, t.unit_number, t.driver_name,
            t.pickup_address, t.delivery_address, t.route_miles, t.bonus_miles,
            t.pay_model, t.rate_per_mile, t.driver_percent, t.load_revenue,
            t.accessorial_pay, t.total_driver_pay, t.detention_minutes,
            t.pickup_checkin_at, t.delivery_checkout_at,
            (SELECT COUNT(*) FROM bol_documents b WHERE b.trip_id = t.id) AS bol_count
     FROM trips t WHERE t.org_id = $1 ORDER BY t.created_at DESC`,
    [tenant.id],
  );
  const headers = [
    'Load#','Customer','Status','Unit#','Driver','Pickup','Delivery',
    'RouteMiles','BonusMiles','TotalPaidMiles','PayModel','CPM','Percent',
    'LoadRevenue','Accessorials','TotalDriverPay','DetentionMin','PickupCheckIn','DeliveryCheckOut','BOLCount',
  ];
  const escape = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    headers.join(','),
    ...result.rows.map((r: any) =>
      [
        r.load_number, r.customer_name, r.status, r.unit_number, r.driver_name,
        r.pickup_address, r.delivery_address, r.route_miles, r.bonus_miles,
        Number(r.route_miles) + Number(r.bonus_miles), r.pay_model, r.rate_per_mile,
        r.driver_percent, r.load_revenue, r.accessorial_pay, r.total_driver_pay,
        r.detention_minutes, r.pickup_checkin_at, r.delivery_checkout_at, r.bol_count,
      ].map(escape).join(','),
    ),
  ];
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="fleetcore-accounting-${tenant.slug}.csv"`);
  res.send(lines.join('\n'));
});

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

app.post('/api/trips', async (req, res) => {
  const parsed = TripInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid trip payload', details: parsed.error.flatten() });
    return;
  }
  const tenant = await resolveTenant(req);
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

  let vehicleId: string | null = null;
  if (d.unitNumber) {
    const vRes = await query<{ id: string }>(
      `SELECT id FROM vehicles WHERE org_id = $1 AND unit_number = $2 LIMIT 1`,
      [tenant.id, d.unitNumber],
    );
    vehicleId = vRes.rows[0]?.id ?? null;
  }

  const inserted = await query(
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
      tenant.id, d.loadNumber, d.referenceNumber ?? null, d.customerName ?? null, d.status,
      vehicleId, d.unitNumber ?? null, d.driverEmail ?? null, d.driverName ?? null,
      d.pickupName, d.pickupAddress, d.pickupLat ?? null, d.pickupLng ?? null, d.pickupScheduledAt ?? null,
      d.deliveryName, d.deliveryAddress, d.deliveryLat ?? null, d.deliveryLng ?? null, d.deliveryScheduledAt ?? null,
      d.routeMiles, d.bonusMiles, d.bonusReason ?? null, d.payModel, d.ratePerMile,
      d.loadRevenue, d.driverPercent, d.flatRate, d.accessorialPay, totalPay, d.notes ?? null,
    ],
  );
  res.status(201).json({ trip: inserted.rows[0] });
});

// Update trip (bonus miles, pay model, status, etc.)
app.put('/api/trips/:id', async (req, res) => {
  const existingRes = await query(`SELECT * FROM trips WHERE id = $1`, [req.params.id]);
  if (!existingRes.rowCount) {
    res.status(404).json({ error: 'Trip not found' });
    return;
  }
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

  const updated = await query(
    `UPDATE trips SET
       status = $2, route_miles = $3, bonus_miles = $4, bonus_reason = $5,
       pay_model = $6, rate_per_mile = $7, load_revenue = $8, driver_percent = $9,
       flat_rate = $10, accessorial_pay = $11, total_driver_pay = $12,
       notes = $13, completed_at = CASE WHEN $2 IN ('completed','delivered') THEN COALESCE(completed_at, NOW()) ELSE completed_at END,
       updated_at = NOW()
     WHERE id = $1
     RETURNING id, load_number AS "loadNumber", status, route_miles AS "routeMiles", bonus_miles AS "bonusMiles", total_driver_pay AS "totalDriverPay"`,
    [
      req.params.id, merged.status, merged.routeMiles, merged.bonusMiles, merged.bonusReason,
      merged.payModel, merged.ratePerMile, merged.loadRevenue, merged.driverPercent,
      merged.flatRate, merged.accessorialPay, totalPay, merged.notes,
    ],
  );
  res.json({ trip: mapTrip(updated.rows[0]) });
});

// List BOL/POD documents for a trip
app.get('/api/trips/:id/bols', async (req, res) => {
  const result = await query(
    `SELECT id, trip_id AS "tripId", doc_type AS "docType", title, s3_bucket AS "s3Bucket",
            s3_key AS "s3Key", original_filename AS "originalFilename", mime_type AS "mimeType",
            file_size_bytes::bigint AS "fileSizeBytes", uploaded_via AS "uploadedVia",
            uploaded_by_email AS "uploadedByEmail", created_at AS "createdAt"
     FROM bol_documents WHERE trip_id = $1 ORDER BY created_at DESC`,
    [req.params.id],
  );
  const items = await Promise.all(
    result.rows.map(async (r: any) => {
      let downloadUrl: string | undefined;
      try {
        downloadUrl = await createPresignedDownloadUrl(r.s3Bucket, r.s3Key, 3600);
      } catch {
        downloadUrl = undefined;
      }
      return { ...r, downloadUrl };
    }),
  );
  res.json({ items });
});

// Upload scanned BOL/POD/Receipt into tenant's isolated S3 prefix
app.post('/api/trips/:id/bols', upload.single('file'), async (req, res) => {
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'File is required' });
    return;
  }
  const tripRes = await query(
    `SELECT t.id, t.org_id, t.load_number, COALESCE(o.s3_prefix, 'tenants/' || o.slug || '/') AS s3_prefix
     FROM trips t JOIN organizations o ON o.id = t.org_id
     WHERE t.id = $1`,
    [req.params.id],
  );
  if (!tripRes.rowCount) {
    res.status(404).json({ error: 'Trip not found' });
    return;
  }
  const trip = tripRes.rows[0];
  const docType = String(req.body.docType || 'bol');
  const title = String(req.body.title || `${docType.toUpperCase()} — ${trip.load_number}`);
  const uploadedVia = String(req.body.uploadedVia || 'admin_portal');
  const uploadedByEmail = String(req.body.uploadedByEmail || '').trim() || null;

  const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
  const s3Key = `${trip.s3_prefix}loads/${trip.load_number}/${docType}/${Date.now()}-${safeName}`;
  const checksum = crypto.createHash('sha256').update(file.buffer).digest('hex');

  await uploadBufferToS3(DOCUMENTS_BUCKET, s3Key, file.buffer, file.mimetype);
  await query(`UPDATE organizations SET s3_used_bytes = s3_used_bytes + $2 WHERE id = $1`, [trip.org_id, file.size]);

  const inserted = await query(
    `INSERT INTO bol_documents (
       org_id, trip_id, doc_type, title, s3_bucket, s3_key,
       original_filename, mime_type, file_size_bytes, sha256_checksum,
       uploaded_by_email, uploaded_via
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING id, doc_type AS "docType", title, s3_key AS "s3Key"`,
    [
      trip.org_id, trip.id, docType, title, DOCUMENTS_BUCKET, s3Key,
      file.originalname, file.mimetype, file.size, checksum, uploadedByEmail, uploadedVia,
    ],
  );

  res.status(201).json({ bol: inserted.rows[0] });
});

// Battery-friendly Geofence Auto Check-In / Check-Out event handler
// Reads live thresholds controlled by Admin Portal OR Jenkins job parameters!
app.post('/api/trips/:id/geofence-event', async (req, res) => {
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
  const tripRes = await query(
    `SELECT t.id, t.org_id, t.status, t.pickup_checkin_at, t.delivery_checkin_at,
            o.geofence_radius_miles, o.geofence_dwell_minutes
     FROM trips t JOIN organizations o ON o.id = t.org_id
     WHERE t.id = $1`,
    [req.params.id],
  );
  if (!tripRes.rowCount) {
    res.status(404).json({ error: 'Trip not found' });
    return;
  }
  const trip = tripRes.rows[0];
  const e = parsed.data;
  const radius = Number(trip.geofence_radius_miles);
  const dwellMin = Number(trip.geofence_dwell_minutes);

  // Enforce pass-by protection: reject auto check-in if observed dwell < configured wait time
  let effectiveEvent = e.eventType;
  if (e.eventType === 'DWELL_CHECKIN' && e.dwellMinutesObserved !== undefined && e.dwellMinutesObserved < dwellMin) {
    effectiveEvent = 'IGNORED_PASSBY';
  }

  await query(
    `INSERT INTO geofence_events (
       org_id, trip_id, stop_type, event_type, lat, lng,
       distance_miles, dwell_minutes_observed, radius_threshold_miles,
       dwell_threshold_minutes, battery_percent
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      trip.org_id, trip.id, e.stopType, effectiveEvent, e.lat ?? null, e.lng ?? null,
      e.distanceMiles ?? null, e.dwellMinutesObserved ?? null, radius, dwellMin, e.batteryPercent ?? null,
    ],
  );

  if (effectiveEvent === 'DWELL_CHECKIN') {
    if (e.stopType === 'pickup') {
      await query(
        `UPDATE trips SET pickup_checkin_at = COALESCE(pickup_checkin_at, NOW()), pickup_checkin_source = 'geofence_auto', status = 'at_pickup', updated_at = NOW() WHERE id = $1`,
        [trip.id],
      );
    } else {
      await query(
        `UPDATE trips SET delivery_checkin_at = COALESCE(delivery_checkin_at, NOW()), delivery_checkin_source = 'geofence_auto', status = 'at_delivery', updated_at = NOW() WHERE id = $1`,
        [trip.id],
      );
    }
  } else if (effectiveEvent === 'EXIT_CHECKOUT') {
    if (e.stopType === 'pickup') {
      await query(
        `UPDATE trips SET
           pickup_checkout_at = NOW(),
           status = 'in_transit',
           detention_minutes = detention_minutes + GREATEST(0, COALESCE(EXTRACT(EPOCH FROM (NOW() - pickup_checkin_at))::int / 60 - 120, 0)),
           updated_at = NOW()
         WHERE id = $1`,
        [trip.id],
      );
    } else {
      await query(
        `UPDATE trips SET
           delivery_checkout_at = NOW(),
           status = 'delivered',
           detention_minutes = detention_minutes + GREATEST(0, COALESCE(EXTRACT(EPOCH FROM (NOW() - delivery_checkin_at))::int / 60 - 120, 0)),
           completed_at = COALESCE(completed_at, NOW()),
           updated_at = NOW()
         WHERE id = $1`,
        [trip.id],
      );
    }
  }

  res.json({
    ok: true,
    appliedEvent: effectiveEvent,
    thresholds: { radiusMiles: radius, dwellMinutes: dwellMin },
  });
});

app.get('/api/trips/:id/geofence-events', async (req, res) => {
  const result = await query(
    `SELECT id, stop_type AS "stopType", event_type AS "eventType",
            distance_miles AS "distanceMiles", dwell_minutes_observed AS "dwellMinutesObserved",
            radius_threshold_miles AS "radiusThresholdMiles", dwell_threshold_minutes AS "dwellThresholdMinutes",
            battery_percent AS "batteryPercent", created_at AS "createdAt"
     FROM geofence_events WHERE trip_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [req.params.id],
  );
  res.json({ items: result.rows });
});

app.listen(PORT, () => {
  console.log(`[trips-service] listening on :${PORT}`);
});
